import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";
import { boot, editor, saved } from "./rich-helpers.js";

async function mountNote(page, text, { settings = {} } = {}) {
  await installFolio(page);
  await page.addInitScript(
    ({ text, settings }) => {
      const doc = {
        id: "doc-1",
        name: "FoldMotion.md",
        path: "C:/kb/FoldMotion.md",
        text,
        version: "v1",
      };
      window.folio = folioTest.mock({
        ready: async () => ({
          incoming: [doc],
          restored: [],
          roots: [{ id: "kb", name: "kb", path: "C:/kb" }],
          settings: {
            language: "zh-CN",
            sidebar: false,
            outline: true,
            outlineSide: "right",
            richEdit: true,
            editSplit: false,
            ...settings,
          },
        }),
        read: async () => ({ ...doc, unchanged: true }),
      });
    },
    { text, settings },
  );
  await page.goto("/");
}

function sampleMotion(
  page,
  {
    clipSelector,
    containerSelector = null,
    anchorSelector,
    belowSelector,
    scrollerSelector,
  },
) {
  return page.evaluate(
    ({
      clipSelector,
      containerSelector,
      anchorSelector,
      belowSelector,
      scrollerSelector,
    }) => {
      const clip = document.querySelector(clipSelector);
      const container = containerSelector
        ? document.querySelector(containerSelector)
        : clip;
      const anchor = document.querySelector(anchorSelector);
      const below = belowSelector
        ? document.querySelector(belowSelector)
        : null;
      const scroller = document.querySelector(scrollerSelector);
      const frames = [];
      let stop = false;
      window.__stopFoldSample = () => {
        stop = true;
        return frames;
      };
      const record = () => {
        const sr = scroller.getBoundingClientRect();
        const cr = clip.getBoundingClientRect();
        const ctr = container.getBoundingClientRect();
        const ar = anchor.getBoundingClientRect();
        const br = below ? below.getBoundingClientRect() : null;
        const p = clip.querySelector("p");
        frames.push({
          t: performance.now(),
          clipH: cr.height,
          containerH: ctr.height,
          containerBottom: ctr.bottom - sr.top,
          anchorY: ar.top - sr.top,
          belowY: br ? br.top - sr.top : null,
          transform: p ? getComputedStyle(p).transform : "none",
          animating: Boolean(document.querySelector("[data-fold-animating]")),
        });
      };
      record();
      const step = () => {
        if (stop) return;
        record();
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    {
      clipSelector,
      containerSelector,
      anchorSelector,
      belowSelector,
      scrollerSelector,
    },
  );
}

async function finishSample(page, waitMs = 380) {
  await page.waitForTimeout(waitMs);
  return page.evaluate(() => window.__stopFoldSample());
}

function analyzeFrames(frames, expanding) {
  const initial = frames[0];
  const final = frames[frames.length - 1];
  const minH = Math.min(initial.clipH, final.clipH);
  const maxH = Math.max(initial.clipH, final.clipH);
  const intermediate = frames.filter(
    (f) => f.clipH > minH + 2 && f.clipH < maxH - 2,
  );
  let monotonic = true;
  for (let i = 1; i < frames.length; i++) {
    const diff = frames[i].clipH - frames[i - 1].clipH;
    const ctrDiff = frames[i].containerH - frames[i - 1].containerH;
    if (
      expanding
        ? diff < -0.75 || ctrDiff < -0.75
        : diff > 0.75 || ctrDiff > 0.75
    ) {
      monotonic = false;
      break;
    }
  }
  const maxAnchorDrift = Math.max(
    ...frames.map((f) => Math.abs(f.anchorY - initial.anchorY)),
  );
  let maxBelowErr = 0;
  if (initial.belowY != null) {
    const baseGap = initial.belowY - initial.containerBottom;
    for (const f of frames) {
      const expected = f.containerBottom + baseGap;
      maxBelowErr = Math.max(maxBelowErr, Math.abs(f.belowY - expected));
    }
  }
  const hasTransform = frames.some(
    (f) => f.transform && f.transform !== "none",
  );
  return {
    initialH: initial.clipH,
    finalH: final.clipH,
    intermediateCount: intermediate.length,
    monotonic,
    maxAnchorDrift,
    maxBelowErr,
    hasTransform,
  };
}

const sectionNote = [
  "# Motion Note",
  "",
  "## Lead",
  "",
  Array.from(
    { length: 10 },
    (_, i) => `Lead filler paragraph ${i + 1} for scroll offset.`,
  ).join("\n\n"),
  "",
  "## Target Section",
  "",
  "First line inside target section.",
  "",
  "Second line inside target section.",
  "",
  "Third line inside target section.",
  "",
  "Fourth line inside target section.",
  "",
  "## Below Section",
  "",
  "Paragraph below target.",
  "",
  Array.from(
    { length: 24 },
    (_, i) => `Tail paragraph ${i + 1} for scroll room.`,
  ).join("\n\n"),
  "",
].join("\n");

test("section fold animates height monotonically, pins anchor row, moves below content, and caps >1vp travel", async ({
  page,
}) => {
  await mountNote(page, sectionNote);
  const targetFold = page.locator(
    '#content .note-section[data-fold-key="target-section"] > h2 > .fold',
  );
  await expect(targetFold).toBeVisible();

  // Scroll so Target Section sits in mid-viewport and has room above and below.
  await page.evaluate(() => {
    const reader = document.getElementById("reader");
    const sec = document.querySelector(
      '#content .note-section[data-fold-key="target-section"]',
    );
    reader.scrollTop = sec.offsetTop - 160;
  });

  await sampleMotion(page, {
    clipSelector:
      '#content .note-section[data-fold-key="target-section"] > .section-body',
    containerSelector: '#content .note-section[data-fold-key="target-section"]',
    anchorSelector:
      '#content .note-section[data-fold-key="target-section"] > h2',
    belowSelector: '#content .note-section[data-fold-key="below-section"]',
    scrollerSelector: "#reader",
  });
  await targetFold.click();
  const collapseFrames = await finishSample(page);
  const collapseStats = analyzeFrames(collapseFrames, false);
  expect(collapseStats.intermediateCount).toBeGreaterThanOrEqual(2);
  expect(collapseStats.monotonic).toBe(true);
  expect(collapseStats.maxAnchorDrift).toBeLessThanOrEqual(1);
  expect(collapseStats.maxBelowErr).toBeLessThanOrEqual(1);
  expect(collapseStats.hasTransform).toBe(false);
  expect(collapseStats.finalH).toBe(0);

  // Expand back and verify per-frame invariants.
  await sampleMotion(page, {
    clipSelector:
      '#content .note-section[data-fold-key="target-section"] > .section-body',
    containerSelector: '#content .note-section[data-fold-key="target-section"]',
    anchorSelector:
      '#content .note-section[data-fold-key="target-section"] > h2',
    belowSelector: '#content .note-section[data-fold-key="below-section"]',
    scrollerSelector: "#reader",
  });
  await targetFold.click();
  const expandFrames = await finishSample(page);
  const expandStats = analyzeFrames(expandFrames, true);
  expect(expandStats.intermediateCount).toBeGreaterThanOrEqual(2);
  expect(expandStats.monotonic).toBe(true);
  expect(expandStats.maxAnchorDrift).toBeLessThanOrEqual(1);
  expect(expandStats.maxBelowErr).toBeLessThanOrEqual(1);
  expect(expandStats.hasTransform).toBe(false);
  expect(expandStats.finalH).toBeGreaterThan(100);
});

test("long >1vp section animates only up to one viewport and snaps the rest", async ({
  page,
}) => {
  const longSec = [
    "# Long Note",
    "",
    "## Very Long",
    "",
    Array.from(
      { length: 45 },
      (_, i) =>
        `Long body line ${i + 1} with enough height to exceed one viewport easily.`,
    ).join("\n\n"),
    "",
    "## After Long",
    "",
    "Tail.",
  ].join("\n");
  await mountNote(page, longSec);
  const fold = page.locator(
    '#content .note-section[data-fold-key="very-long"] > h2 > .fold',
  );
  const vpH = await page.evaluate(
    () => document.getElementById("reader").clientHeight,
  );

  await sampleMotion(page, {
    clipSelector:
      '#content .note-section[data-fold-key="very-long"] > .section-body',
    containerSelector: '#content .note-section[data-fold-key="very-long"]',
    anchorSelector: '#content .note-section[data-fold-key="very-long"] > h2',
    belowSelector: '#content .note-section[data-fold-key="after-long"]',
    scrollerSelector: "#reader",
  });
  await fold.click();
  const collapseFrames = await finishSample(page);
  const collapseAnimating = collapseFrames.filter((f) => f.animating);
  expect(collapseAnimating.length).toBeGreaterThanOrEqual(2);
  for (const f of collapseAnimating) {
    expect(f.clipH).toBeLessThanOrEqual(vpH + 8);
  }
  expect(collapseFrames.at(-1).clipH).toBe(0);

  await sampleMotion(page, {
    clipSelector:
      '#content .note-section[data-fold-key="very-long"] > .section-body',
    containerSelector: '#content .note-section[data-fold-key="very-long"]',
    anchorSelector: '#content .note-section[data-fold-key="very-long"] > h2',
    belowSelector: '#content .note-section[data-fold-key="after-long"]',
    scrollerSelector: "#reader",
  });
  await fold.click();
  const expandFrames = await finishSample(page);
  const midAnimating = expandFrames.filter((f) => f.animating);
  expect(midAnimating.length).toBeGreaterThanOrEqual(2);
  for (const f of midAnimating) {
    expect(f.clipH).toBeLessThanOrEqual(vpH + 8);
  }
  expect(expandFrames.at(-1).clipH).toBeGreaterThan(vpH + 100);
});

test("<details> in Read mode and Rich editor animates monotonically and keeps anchor y", async ({
  page,
}) => {
  const detailsNote = [
    "# Details Note",
    "",
    Array.from({ length: 8 }, (_, i) => `Intro paragraph ${i + 1}.`).join(
      "\n\n",
    ),
    "",
    "<details open>",
    "<summary>Proof block</summary>",
    "",
    "Line one of proof.",
    "",
    "Line two of proof.",
    "",
    "Line three of proof.",
    "",
    "Line four of proof.",
    "",
    "</details>",
    "",
    "Paragraph right below details.",
    "",
    Array.from({ length: 24 }, (_, i) => `After paragraph ${i + 1}.`).join(
      "\n\n",
    ),
  ].join("\n");

  await mountNote(page, detailsNote);
  await page.evaluate(() => {
    const reader = document.getElementById("reader");
    const d = document.querySelector("#content details:not(.front-matter)");
    reader.scrollTop = d.offsetTop - 160;
  });

  const summary = page.locator("#content details:not(.front-matter) > summary");
  await sampleMotion(page, {
    clipSelector: "#content details:not(.front-matter)",
    anchorSelector: "#content details:not(.front-matter) > summary",
    belowSelector: "#content details:not(.front-matter) + p",
    scrollerSelector: "#reader",
  });
  await summary.click();
  const collapseFrames = await finishSample(page);
  const collapseStats = analyzeFrames(collapseFrames, false);
  expect(collapseStats.intermediateCount).toBeGreaterThanOrEqual(2);
  expect(collapseStats.monotonic).toBe(true);
  expect(collapseStats.maxAnchorDrift).toBeLessThanOrEqual(1);
  expect(collapseStats.maxBelowErr).toBeLessThanOrEqual(1.5);
  expect(collapseStats.hasTransform).toBe(false);

  await sampleMotion(page, {
    clipSelector: "#content details:not(.front-matter)",
    anchorSelector: "#content details:not(.front-matter) > summary",
    belowSelector: "#content details:not(.front-matter) + p",
    scrollerSelector: "#reader",
  });
  await summary.click();
  const expandFrames = await finishSample(page);
  const expandStats = analyzeFrames(expandFrames, true);
  expect(expandStats.intermediateCount).toBeGreaterThanOrEqual(2);
  expect(expandStats.monotonic).toBe(true);
  expect(expandStats.maxAnchorDrift).toBeLessThanOrEqual(1);
  expect(expandStats.maxBelowErr).toBeLessThanOrEqual(1.5);

  // Rich editor <details>: open and close keep Markdown identical and animate cleanly.
  const richNote =
    "Before.\n\n<details>\n<summary>Folded</summary>\n\nBody A.\n\nBody B.\n\nBody C.\n\n</details>\n\nAfter.\n";
  await boot(page, richNote);
  const richSummary = editor(page).locator(".rich-summary").first();
  const box = await richSummary.boundingBox();
  await sampleMotion(page, {
    clipSelector: "#rich .rich-details",
    anchorSelector: "#rich .rich-summary",
    belowSelector: "#rich .rich-details + p",
    scrollerSelector: "#rich-reader",
  });
  await page.mouse.click(box.x - 10, box.y + box.height / 2);
  const richFrames = await finishSample(page);
  const richStats = analyzeFrames(richFrames, true);
  expect(richStats.intermediateCount).toBeGreaterThanOrEqual(2);
  expect(richStats.monotonic).toBe(true);
  expect(richStats.maxAnchorDrift).toBeLessThanOrEqual(1);
  expect(await saved(page)).toBe(richNote);
});

test("long code block fold animates height and pins toolbar", async ({
  page,
}) => {
  const codeLines = Array.from(
    { length: 42 },
    (_, i) => `const line${i} = ${i};`,
  ).join("\n");
  const codeNote = `# Code\n\n\`\`\`js\n${codeLines}\n\`\`\`\n\nBelow code.\n`;
  await mountNote(page, codeNote);
  const foldBtn = page.locator("#content .code-fold").first();
  await expect(foldBtn).toBeVisible();

  await sampleMotion(page, {
    clipSelector: "#content .code-block > pre",
    anchorSelector: "#content .code-block > .code-toolbar",
    belowSelector: "#content .code-block + p",
    scrollerSelector: "#reader",
  });
  await foldBtn.click();
  const frames = await finishSample(page);
  const stats = analyzeFrames(frames, true);
  expect(stats.intermediateCount).toBeGreaterThanOrEqual(2);
  expect(stats.monotonic).toBe(true);
  expect(stats.maxAnchorDrift).toBeLessThanOrEqual(1);
});

test("reduced motion, bulk > 8, navigation reveal, and mid-animation input are instant/snap cleanly", async ({
  page,
  browser,
}) => {
  // 1. Reduced motion -> instant (0 intermediate frames).
  const rmCtx = await browser.newContext({
    reducedMotion: "reduce",
    locale: "zh-CN",
  });
  const rmPage = await rmCtx.newPage();
  await mountNote(rmPage, sectionNote);
  await sampleMotion(rmPage, {
    clipSelector:
      '#content .note-section[data-fold-key="target-section"] > .section-body',
    anchorSelector:
      '#content .note-section[data-fold-key="target-section"] > h2',
    belowSelector: '#content .note-section[data-fold-key="below-section"]',
    scrollerSelector: "#reader",
  });
  await rmPage
    .locator(
      '#content .note-section[data-fold-key="target-section"] > h2 > .fold',
    )
    .click();
  const rmFrames = await finishSample(rmPage, 60);
  const rmStats = analyzeFrames(rmFrames, false);
  expect(rmStats.intermediateCount).toBe(0);
  expect(rmStats.finalH).toBe(0);
  await rmCtx.close();

  // 2. Bulk > 8 sections -> instant (0 intermediate frames).
  const bulkNote = [
    "# Bulk",
    ...Array.from(
      { length: 10 },
      (_, i) => `\n## Sec ${i + 1}\n\nBody for section ${i + 1}.\n`,
    ),
  ].join("\n");
  await mountNote(page, bulkNote);
  await sampleMotion(page, {
    clipSelector:
      '#content .note-section[data-fold-key="sec-1"] > .section-body',
    containerSelector: '#content .note-section[data-fold-key="sec-1"]',
    anchorSelector: '#content .note-section[data-fold-key="sec-1"] > h2',
    belowSelector: '#content .note-section[data-fold-key="sec-2"]',
    scrollerSelector: "#reader",
  });
  await page.locator("#outline-collapse").click();
  const bulkFrames = await finishSample(page, 60);
  const bulkStats = analyzeFrames(bulkFrames, false);
  expect(bulkStats.intermediateCount).toBe(0);
  expect(await page.locator("#content .note-section.collapsed").count()).toBe(
    10,
  );

  // 3. Find navigation reveal inside folded section & <details> -> instant.
  const navNote = [
    "# Nav",
    "",
    "## Hidden Sec",
    "",
    "NeedleSectionTarget here.",
    "",
    "<details><summary>ClosedBox</summary>",
    "",
    "NeedleDetailsTarget here.",
    "",
    "</details>",
  ].join("\n");
  await mountNote(page, navNote);
  await page
    .locator('#content .note-section[data-fold-key="hidden-sec"] > h2 > .fold')
    .click();
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+f");
  await page.locator("#find-bar input").fill("NeedleSectionTarget");
  expect(
    await page.evaluate(() =>
      Boolean(document.querySelector("[data-fold-animating]")),
    ),
  ).toBe(false);
  await expect(
    page.locator('#content .note-section[data-fold-key="hidden-sec"]'),
  ).not.toHaveClass(/collapsed/);
  await page.locator("#find-bar input").fill("NeedleDetailsTarget");
  expect(
    await page.evaluate(() =>
      Boolean(document.querySelector("[data-fold-animating]")),
    ),
  ).toBe(false);
  await expect(
    page.locator("#content details:not(.front-matter)"),
  ).toHaveAttribute("open", "");

  // 4. Mid-animation click snaps and acts on final layout.
  await mountNote(page, sectionNote);
  const targetSec = page.locator(
    '#content .note-section[data-fold-key="target-section"]',
  );
  const foldBtn = targetSec.locator("> h2 > .fold");
  const openH = await targetSec
    .locator("> .section-body")
    .evaluate((el) => el.getBoundingClientRect().height);
  // Click and sample frames inside the page: the first frame whose height
  // has moved, so a slow runner cannot let the animation pass unseen.
  const midH = await targetSec.evaluate(
    (sec, open) =>
      new Promise((resolve) => {
        const body = sec.querySelector(":scope > .section-body");
        sec.querySelector(":scope > h2 > .fold").click();
        let frames = 0;
        const step = () => {
          const h = body.getBoundingClientRect().height;
          if (h < open - 2 || ++frames > 60) resolve(h);
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    openH,
  );
  expect(midH).toBeGreaterThan(2);
  expect(midH).toBeLessThan(openH - 2);
  await foldBtn.click();
  await page.waitForTimeout(350);
  await expect(targetSec).not.toHaveClass(/collapsed/);
  expect(
    await page.evaluate(
      () =>
        document.querySelectorAll("[data-fold-animating],[data-fold-clip]")
          .length,
    ),
  ).toBe(0);
  const settledH = await targetSec
    .locator("> .section-body")
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.abs(settledH - openH)).toBeLessThanOrEqual(1);
});
