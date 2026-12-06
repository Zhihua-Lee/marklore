import { test, expect } from "@playwright/test";
import { installFolio, openSettingsPage } from "./fixtures.js";

test("outline renders heading math safely and source edits preserve navigation", async ({
  page,
}) => {
  await boot(page);
  await page.getByRole("button", { name: "源码", exact: true }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(
    String.raw`

## **Riesz** $L^*w\\in V$ and \\(\\ell_w\\)

### $|x|$ $$\\xrightarrow{Riesz}$$ [target](https://example.com) ![alt](https://example.com/a.png)

### <img src=x onerror=alert(1)> safe
`.replaceAll("\\\\", "\\"),
  );
  await page.keyboard.insertText("\n\nFollowing paragraph.\n\n".repeat(40));
  const outline = page.locator("#outline");
  const riesz = outline.locator("button").filter({ hasText: "Riesz" }).first();
  await expect(riesz.locator(".katex")).toHaveCount(2);
  await expect(
    outline.locator("strong").filter({ hasText: "Riesz" }),
  ).toHaveCount(1);
  await expect(outline.locator("svg path[d]")).not.toHaveCount(0);
  await expect(
    outline.locator("a,img,script,input,button button,[onerror]"),
  ).toHaveCount(0);
  expect(await outline.innerHTML()).not.toMatch(/[\uE000-\uF8FF]/);
  await page.getByRole("button", { name: "阅读", exact: true }).click();
  await riesz.click();
  await expect
    .poll(() =>
      page.locator("#reader").evaluate((el) => {
        const heading = [...el.querySelectorAll("h2")].find((h) =>
          h.textContent.includes("Riesz"),
        );
        return Math.abs(
          heading.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            32,
        );
      }),
    )
    .toBeLessThan(60);
  await page.screenshot({ path: ".local/outline-math-v0110.png" });
});

test("source edits update the outline without redrawing the hidden preview", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    window.mock.previewHeading = document.querySelector("#content h1");
  });
  await page.getByRole("button", { name: "源码", exact: true }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n\n## Updated source outline\n");
  await expect(
    page
      .locator("#outline")
      .getByRole("button", { name: "Updated source outline", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        window.mock.previewHeading === document.querySelector("#content h1"),
    ),
  ).toBe(true);
  await expect(page.locator("#content h2")).toHaveCount(0);
  await page.getByRole("button", { name: "阅读", exact: true }).click();
  await expect(page.locator("#content h2")).toContainText(
    "Updated source outline",
  );
});

const mathText = String.raw`# 混排 Typography

普通中文 English text **重要 Strong**。

阅读时，字体应该让推理本身成为重点，而不是让眼睛费力辨认。 Clear typography keeps attention on the argument. Compare the size and weight of Latin letters, Chinese characters, and mathematical notation in the same paragraph.

$x + \mathbf{v} + \boldsymbol{\theta} + \text{中文} + \textbf{粗体}$
`;
const longText = Array.from(
  { length: 55 },
  (_, i) =>
    `## Section ${i}\n\nParagraph ${i}: 中文 English notes keep the same reading position when panels move. ${"A long sentence makes wrapping depend on the available reading width. ".repeat(3)}\n\n$x_${i}^2$\n\n`,
).join("");

async function boot(page, { count = 1, text = mathText } = {}) {
  await installFolio(page);
  await page.addInitScript(
    ({ count, text }) => {
      const files = Array.from({ length: count }, (_, i) => ({
        id: `appearance-${i}`,
        name: `Note ${i} — 很长的中英文标题 Long notebook title.md`,
        path: `C:/synthetic/appearance-${i}.md`,
        text,
        version: "v1",
      }));
      window.mock = { files, handlers: {}, session: null };
      window.folio = folioTest.mock({
        on: (name, fn) => {
          window.mock.handlers[name] = fn;
        },
        ready: async () => ({
          incoming: files,
          restored: [],
          roots: [],
          settings: JSON.parse(
            localStorage.getItem("appearance-session") || "null",
          )?.settings,
        }),
        session: async (value) => {
          window.mock.session = value;
          localStorage.setItem("appearance-session", JSON.stringify(value));
        },
        pickFiles: async () => [],
        link: async () => null,
      });
    },
    { count, text },
  );
  await page.goto("/");
  await expect(page.getByRole("tab")).toHaveCount(count);
  await expect(page.locator("#content h1, #content h2").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function appearance(page, section = "settings-reading") {
  await openSettingsPage(page, section);
  await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
}
async function closeAppearance(page) {
  await page.getByRole("button", { name: "关闭设置" }).click();
}
async function actualFonts(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const evidence = {};
  for (const [name, selector] of Object.entries({
    prose: "#content p [data-text-from]",
    math: "#content .katex .mathnormal",
    cjkMath: "#content .katex .cjk_fallback:not(.textbf)",
  })) {
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    expect(nodeId, selector).toBeGreaterThan(0);
    evidence[name] = (
      await cdp.send("CSS.getPlatformFontsForNode", { nodeId })
    ).fonts;
  }
  await cdp.detach();
  return evidence;
}

test("default layout separates the left library from the right outline", async ({
  page,
}) => {
  await boot(page);
  await expect(page.locator("#sidebar > #library-panel")).toBeVisible();
  await expect(page.locator("#right-sidebar > #outline-panel")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "切换文件夹浏览" }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("button", { name: "切换本文目录" }),
  ).toHaveAttribute("aria-expanded", "true");
  const geometry = await page.evaluate(() => {
    const library = document
      .querySelector("#library-panel")
      .getBoundingClientRect();
    const main = document.querySelector("main").getBoundingClientRect();
    const outline = document
      .querySelector("#outline-panel")
      .getBoundingClientRect();
    return {
      libraryRight: library.right,
      mainLeft: main.left,
      mainRight: main.right,
      outlineLeft: outline.left,
    };
  });
  expect(geometry.libraryRight).toBeLessThanOrEqual(geometry.mainLeft + 1);
  expect(geometry.outlineLeft).toBeGreaterThanOrEqual(geometry.mainRight - 1);
  await page.getByRole("button", { name: "导出", exact: true }).click();
  await page.screenshot({ path: ".local/visual-v012/menu.png" });
  await page.keyboard.press("Escape");
});

test("panels stack, swap, hide and restore their saved locations", async ({
  page,
}) => {
  await boot(page);
  await appearance(page, "settings-appearance");
  await page.locator("#outline-placement").selectOption("left");
  await expect(page.locator("#sidebar")).toHaveAttribute(
    "data-stacked",
    "true",
  );
  await expect(
    page.locator("#sidebar > .side-panel:not([hidden])"),
  ).toHaveCount(2);
  await expect(page.locator("#right-sidebar")).toBeHidden();
  await page.locator("#library-placement").selectOption("right");
  await expect(page.locator("#sidebar > #outline-panel")).toBeVisible();
  await expect(page.locator("#right-sidebar > #library-panel")).toBeVisible();
  await page.locator("#outline-placement").selectOption("hidden");
  await expect(page.locator("#sidebar")).toBeHidden();
  await closeAppearance(page);
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings))
    .toMatchObject({
      sidebar: true,
      librarySide: "right",
      outline: false,
      outlineSide: "left",
    });
  await page.reload();
  await expect(page.locator("#right-sidebar > #library-panel")).toBeVisible();
  await expect(page.locator("#outline-panel")).toBeHidden();
  await page.getByRole("button", { name: "切换本文目录" }).click();
  await expect(page.locator("#sidebar > #outline-panel")).toBeVisible();
});

test("typeface and weight retain mathematical bold, italic and actual CJK font selection", async ({
  page,
}, testInfo) => {
  await boot(page);
  await appearance(page);
  await page.locator("#typeface").selectOption("balanced");
  await closeAppearance(page);
  await page.evaluate(() => document.fonts.ready);
  const evidence = await actualFonts(page);
  console.log("Actual Chromium font selection:", JSON.stringify(evidence));
  await testInfo.attach("actual-platform-fonts", {
    body: JSON.stringify(evidence, null, 2),
    contentType: "application/json",
  });
  // Noto Sans SC is a system font, not bundled. Hosted CI runners lack it, so
  // there the check cannot mean anything; on developer machines it stays strict.
  const hasNoto = [...evidence.prose, ...evidence.cjkMath].some((font) =>
    /Noto Sans SC/i.test(font.familyName),
  );
  test.skip(
    Boolean(process.env.CI) && !hasNoto,
    "Noto Sans SC is not installed on this CI runner",
  );
  // This intentionally fails if the declared unified family silently falls back.
  expect(
    evidence.prose.some((font) => /Noto Sans SC/i.test(font.familyName)),
    JSON.stringify(evidence),
  ).toBe(true);
  expect(
    evidence.math.some(
      (font) => /KaTeX/i.test(font.familyName) && font.isCustomFont,
    ),
    JSON.stringify(evidence),
  ).toBe(true);
  expect(
    evidence.cjkMath.some((font) => /Noto Sans SC/i.test(font.familyName)),
    JSON.stringify(evidence),
  ).toBe(true);
  await page.screenshot({ path: ".local/visual-v012/mixed-type-light.png" });
  await appearance(page);
  await page.screenshot({ path: ".local/visual-v012/appearance-settings.png" });
  for (const [typeface, family] of [
    ["balanced", "Noto Sans SC"],
    ["yahei", "Microsoft YaHei"],
    ["classic", "Arial"],
    ["book", "Cambria"],
  ]) {
    await page.locator("#typeface").selectOption(typeface);
    const staticStack =
      typeface === "yahei" || typeface === "classic" || typeface === "book";
    await expect(page.locator("#weight-note")).toHaveText(
      staticStack ? "系统字体非可变字体，细微浓度不明显" : "",
    );
    for (const weight of ["350", "400", "450", "500", "550"]) {
      await page.locator("#text-weight").selectOption(weight);
      const typography = await page.evaluate(() => {
        const content = document.querySelector("#content"),
          math = content.querySelector(".katex");
        const style = (el) => {
          const css = getComputedStyle(el);
          return {
            family: css.fontFamily,
            weight: css.fontWeight,
            variation: css.fontVariationSettings,
            style: css.fontStyle,
            size: parseFloat(css.fontSize),
            transform: css.transform,
            stroke: css.webkitTextStrokeWidth,
            shadow: css.textShadow,
          };
        };
        return {
          prose: style(content),
          math: style(math),
          bold: style(math.querySelector(".mathbf")),
          symbol: style(math.querySelector(".boldsymbol")),
          cjk: style(math.querySelector(".cjk_fallback:not(.textbf)")),
          cjkBold: style(math.querySelector(".cjk_fallback.textbf")),
          sizeRatio:
            parseFloat(getComputedStyle(math).fontSize) /
            parseFloat(getComputedStyle(content).fontSize),
        };
      });
      expect(typography.prose.family).toContain(family);
      if (typeface === "yahei") {
        expect(
          await page.evaluate(() => document.documentElement.dataset.typeface),
        ).toBe("yahei");
        expect(typography.prose.family).toMatch(/^"?Microsoft YaHei/i);
      }
      expect(typography.prose.weight).toBe(
        staticStack ? (Number(weight) >= 500 ? "500" : "400") : weight,
      );
      expect(typography.math.family).toContain("KaTeX_Main");
      expect(typography.math.weight).toBe("400");
      expect(typography.bold.weight).toBe("700");
      expect(typography.symbol.weight).toBe("700");
      expect(typography.symbol.style).toBe("italic");
      expect(typography.cjk.family).toContain(family);
      expect(typography.cjk.weight).toBe("400");
      expect(typography.cjkBold.weight).toBe("700");
      expect(typography.cjk.size / typography.prose.size).toBeCloseTo(1, 3);
      expect(typography.cjkBold.size / typography.prose.size).toBeCloseTo(1, 3);
      expect(typography.sizeRatio).toBeCloseTo(1.05, 2);
      for (const styles of [typography.prose, typography.math]) {
        expect(styles.transform).toBe("none");
        expect(styles.stroke).toBe("0px");
        expect(styles.shadow).toBe("none");
      }
    }
  }
  await closeAppearance(page);
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings))
    .toMatchObject({ typeface: "book", weight: 550 });
  await page.setViewportSize({ width: 820, height: 900 });
  const readSize = await page
    .locator("#content")
    .evaluate((el) => getComputedStyle(el).fontSize);
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  expect(
    await page
      .locator("#content")
      .evaluate((el) => getComputedStyle(el).fontSize),
  ).toBe(readSize);
});

test("long overflowing tabs keep every close glyph inside the compact bar", async ({
  page,
}) => {
  await boot(page, { count: 50 });
  await expect(page.locator(".topbar")).toHaveAttribute(
    "data-overflow",
    "true",
  );
  await expect(
    page.getByRole("button", { name: "向左浏览标签" }),
  ).toBeVisible();
  for (const width of [1360, 820]) {
    await page.setViewportSize({ width, height: 900 });
    const result = await page.evaluate(() => {
      const bar = document.querySelector(".topbar").getBoundingClientRect(),
        host = document.querySelector("#tabs");
      return {
        height: bar.height,
        overflowY: getComputedStyle(host).overflowY,
        scrollbar: getComputedStyle(host).scrollbarWidth,
        // Narrow tabs drop their close button; every one shown must fit.
        boxes: [...host.querySelectorAll(".tab-close, .tab-close svg")]
          .filter((el) => el.closest(".tab-close").offsetParent !== null)
          .map((el) => {
            const box = el.getBoundingClientRect();
            return {
              top: box.top - bar.top,
              bottom: bar.bottom - box.bottom,
              width: box.width,
              height: box.height,
            };
          }),
      };
    });
    expect(result.height).toBeCloseTo(43, 3);
    expect(result.overflowY).toBe("hidden");
    expect(result.scrollbar).toBe("none");
    for (const box of result.boxes) {
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeGreaterThanOrEqual(0);
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
    }
  }
});

test("arrow controls browse, dragging reorders and keyboard arrows select tabs", async ({
  page,
}) => {
  await boot(page, { count: 50 });
  const scroll = () => page.locator("#tabs").evaluate((el) => el.scrollLeft);
  const selected = await page
    .getByRole("tab", { selected: true })
    .textContent();
  const initial = await scroll();
  await page.getByRole("button", { name: "向左浏览标签" }).click();
  await expect.poll(scroll).toBeLessThan(initial);
  const afterBack = await scroll();
  await page.getByRole("button", { name: "向右浏览标签" }).click();
  await expect.poll(scroll).toBeGreaterThan(afterBack);
  // The strip scrolls smoothly; measure the drag origin only once it is at rest,
  // otherwise the tab under the pointer moves during the gesture.
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await scroll();
        const still = now === last;
        last = now;
        return still;
      },
      { intervals: [120] },
    )
    .toBe(true);
  await expect(page.getByRole("tab", { selected: true })).toHaveText(selected);
  const dragStart = await page.locator("#tabs").evaluate((host) => {
    const viewport = host.getBoundingClientRect();
    for (const label of host.querySelectorAll(".tab-label")) {
      const box = label.getBoundingClientRect();
      const left = Math.max(box.left, viewport.left),
        right = Math.min(box.right, viewport.right);
      // Inactive tabs may be shrunk to a circle: grab one in its middle.
      if (right - left > 20 && label.getAttribute("aria-selected") !== "true")
        return { x: (left + right) / 2, y: (box.top + box.bottom) / 2 };
    }
    throw Error("No visible tab label for drag gesture");
  });
  const beforeDrag = await page.getByRole("tab").allTextContents();
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.mouse.down();
  await page.mouse.move(dragStart.x + 200, dragStart.y, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => page.getByRole("tab").allTextContents())
    .not.toEqual(beforeDrag);
  await expect(page.getByRole("tab", { selected: true })).toHaveText(selected);
  await page.getByRole("tab", { selected: true }).focus();
  await page.keyboard.press("Home");
  await expect(page.getByRole("tab", { selected: true })).toContainText(
    "Note 0 —",
  );
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { selected: true })).toContainText(
    "Note 1 —",
  );
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { selected: true })).toHaveText(selected);
  await expect(page.locator(".tab-label[tabindex='0']")).toHaveCount(1);
});

test("typing keeps tab DOM and does not snap the scrolled-away strip", async ({
  page,
}) => {
  await boot(page, { count: 50 });
  await page.getByRole("button", { name: "源码", exact: true }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.evaluate(() => {
    window.mock.activeButton = document.querySelector(
      ".tab-label[aria-selected='true']",
    );
    document.querySelector("#tabs").scrollLeft = 0;
  });
  await page.keyboard.type("\nKeep the current DOM and strip position.");
  await expect(page.getByRole("tab", { selected: true })).toContainText(
    "● Note 49 —",
  );
  expect(
    await page.evaluate(
      () =>
        window.mock.activeButton ===
        document.querySelector(".tab-label[aria-selected='true']"),
    ),
  ).toBe(true);
  expect(
    await page.locator("#tabs").evaluate((el) => el.scrollLeft),
  ).toBeLessThan(2);
  await expect(page.locator(".cm-content")).toContainText(
    "Keep the current DOM",
  );
});

test("theme and layout retain article nodes and semantic reading position", async ({
  page,
}) => {
  await boot(page, { text: longText });
  await page.locator("#reader").evaluate((el) => {
    const heading = el.querySelector("#section-30");
    el.scrollTop +=
      heading.getBoundingClientRect().top - el.getBoundingClientRect().top - 32;
    window.mock.headingNode = heading;
    window.mock.mathNode = el.querySelector(".katex");
  });
  const delta = () =>
    page
      .locator("#reader")
      .evaluate((el) =>
        Math.abs(
          el.querySelector("#section-30").getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            32,
        ),
      );
  await appearance(page, "settings-appearance");
  await page.locator("#color-theme").selectOption("dark");
  await closeAppearance(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const darkTokens = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      readingInk: cs.getPropertyValue("--reading-ink").trim().toLowerCase(),
      ink: cs.getPropertyValue("--ink").trim().toLowerCase(),
      proseColor: getComputedStyle(document.querySelector("#content")).color,
    };
  });
  expect(darkTokens).toEqual({
    readingInk: "#d3d0ca",
    ink: "#dbe0d8",
    proseColor: "rgb(211, 208, 202)",
  });
  await expect.poll(delta).toBeLessThan(80);
  await page.screenshot({ path: ".local/visual-v012/reading-dark.png" });
  expect(
    await page.evaluate(
      () =>
        window.mock.headingNode === document.querySelector("#section-30") &&
        window.mock.mathNode === document.querySelector("#reader .katex"),
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "切换本文目录" }).click();
  await expect(page.locator("#right-sidebar")).toBeHidden();
  await expect.poll(delta).toBeLessThan(100);
  await appearance(page, "settings-appearance");
  await page.locator("#library-placement").selectOption("right");
  await closeAppearance(page);
  await expect(page.locator("#right-sidebar > #library-panel")).toBeVisible();
  await expect.poll(delta).toBeLessThan(100);
  expect(
    await page.evaluate(
      () => window.mock.headingNode === document.querySelector("#section-30"),
    ),
  ).toBe(true);
});

test("text antialiasing row appears only in desktop builds and yahei HTML export uses system font stack", async ({
  page,
}) => {
  // Without textRendering API (browser build), the control stays hidden.
  await boot(page);
  await appearance(page, "settings-appearance");
  await expect(page.locator("#appearance-advanced-group")).toBeHidden();
  await expect(page.locator("#text-rendering")).toBeHidden();
  await page.locator("#settings-search").fill("抗锯齿");
  await expect(page.locator("#settings-search-results")).toContainText(
    "没有找到匹配的设置",
  );
  await page.locator("#settings-search").fill("");

  // Check yahei HTML export omits Noto subsets and sets Microsoft YaHei stack.
  await page
    .locator('.settings-nav button[data-section="settings-reading"]')
    .click();
  await page.locator("#typeface").selectOption("yahei");
  await closeAppearance(page);
  const exported = await page.evaluate(async () => {
    let captured = null;
    window.folio.exportNote = async (payload) => {
      captured = payload;
      return { canceled: false, warnings: payload.warnings };
    };
    const { exportNote } = await import("/src/export.js");
    await exportNote("html", {
      doc: { name: "Test.md", text: "# Title\n\n测试微软雅黑。" },
      toc: false,
    });
    return captured;
  });
  expect(exported.css).not.toMatch(/noto-sans-sc/i);
  expect(exported.css).toMatch(/font-family:"Microsoft YaHei"/);

  // The serif pairing: HTML export embeds Source Serif subsets (Noto Serif SC
  // only once downloaded, tests/native-fonts.mjs) and Chinese inside formulas
  // follows the same face.
  await appearance(page, "settings-reading");
  await page.locator("#typeface").selectOption("serif");
  await closeAppearance(page);
  const serifExport = await page.evaluate(async () => {
    let captured = null;
    window.folio.exportNote = async (payload) => {
      captured = payload;
      return { canceled: false, warnings: payload.warnings };
    };
    const { exportNote } = await import("/src/export.js");
    await exportNote("html", {
      doc: { name: "Test.md", text: "# Title\n\n测试宋体 $\\text{中文}$。" },
      toc: false,
    });
    return captured;
  });
  expect(serifExport.css).not.toMatch(/noto-serif-sc|user-fonts\//);
  expect(serifExport.css).toMatch(/source-serif-4-latin-standard-normal/);
  // Serif Auto light sets body 400 (CJK 500), headings 725 (CJK 875),
  // strong 750 (CJK 900); Latin is scaled to sit with Chinese, math uses
  // look A scales. (The pinned Chinese faces need the downloaded file.)
  expect(serifExport.css).toMatch(/body\{[^}]*font-weight:400\}/);
  expect(serifExport.css).toMatch(/h1,h2,h3,h4,h5,h6\{font-weight:725\}/);
  expect(serifExport.css).toMatch(/strong,b,th,summary\{font-weight:750\}/);
  expect(serifExport.css).toMatch(/--math-inline-scale:\s*0\.96/);
  expect(serifExport.css).toMatch(/--math-display-scale:\s*1\.06/);
  expect(serifExport.css).toMatch(/--pad-math-y:\s*0\.125em/);
  expect(serifExport.css).toMatch(/size-adjust: 104%/);
  expect(serifExport.css).not.toMatch(/noto-sans-sc/i);
  expect(serifExport.css).toMatch(
    /\.katex \.cjk_fallback\{font-family:"Marklore Serif Latin","Marklore Serif SC"/,
  );

  // Desktop build with textRendering API exposes the control and restart notice.
  await installFolio(page);
  await page.addInitScript(() => {
    const tr = { mode: "auto", effective: "subpixel", scale: 1.25 };
    window.folio = folioTest.mock({
      ready: async () => ({
        incoming: [
          {
            id: "n1",
            name: "n.md",
            path: "C:/notes/n.md",
            version: "1",
            text: "# N\n",
          },
        ],
        restored: [],
        roots: [],
        settings: {},
      }),
      textRendering: async () => ({ ...tr }),
      setTextRendering: async (mode) => {
        tr.mode = mode;
        return { ...tr };
      },
    });
  });
  await page.goto("/");
  await appearance(page, "settings-appearance");
  await page.locator("#appearance-advanced-group summary").click();
  await expect(page.locator("#text-rendering")).toBeVisible();
  await expect(page.locator("#text-rendering")).toHaveValue("auto");
  await expect(page.locator("#text-rendering-note")).toContainText("彩色");
  await expect(page.locator("#text-rendering-note")).not.toContainText(
    "重启后生效",
  );
  await page.locator("#text-rendering").selectOption("grayscale");
  await expect(page.locator("#text-rendering")).toHaveValue("grayscale");
  await expect(page.locator("#text-rendering-note")).toContainText(
    "重启后生效",
  );
});
