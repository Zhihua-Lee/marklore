import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";

const typographyText =
  "# Typography 字体\n\nSource Serif makes long-form English reading feel familiar. 中文与英文并列，**Strong emphasis** 保留层次。\n\nInline $x + \\mathbf{v}$ and code `monospace_code`\n\n```js\nconst readable = true;\n```\n";
const longText = Array.from(
  { length: 60 },
  (_, i) =>
    `## Section ${i}\n\nParagraph ${i}. 中文与 English retain the same position when reading width changes. ${"The current paragraph should remain in view while its lines reflow to the available width. ".repeat(4)}\n\n`,
).join("");

async function boot(page, text = typographyText, folder = false, settings) {
  await installFolio(page);
  await page.addInitScript(
    ({ text, folder, settings }) => {
      const file = {
        id: "minimal-note",
        name: "Layout.md",
        path: "C:/synthetic/Layout.md",
        text,
        version: "v1",
      };
      window.mock = { session: null, handlers: {} };
      window.folio = folioTest.mock({
        on: (name, callback) => {
          window.mock.handlers[name] = callback;
        },
        ready: async () => ({
          incoming: [file],
          restored: [],
          roots: [],
          settings:
            JSON.parse(localStorage.getItem("minimal-session") || "null")
              ?.settings ?? settings,
        }),
        session: async (value) => {
          window.mock.session = value;
          localStorage.setItem("minimal-session", JSON.stringify(value));
        },
        ...(folder
          ? {
              currentFolder: async () => ({
                id: "folder",
                path: "C:/synthetic",
                name: "synthetic",
              }),
            }
          : {}),
        list: async () => {
          window.mock.listCalls = (window.mock.listCalls || 0) + 1;
          return folder
            ? [{ name: "Layout.md", path: file.path, directory: false }]
            : [];
        },
        pickFiles: async () => [],
        link: async () => null,
      });
    },
    { text, folder, settings },
  );
  await page.goto("/");
  await expect(
    page.getByRole("tab", { name: "Layout.md", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#content h1, #content h2").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
async function openAppearance(page, section = "settings-reading") {
  await page.locator("#weight").click();
  await expect(page.locator("#appearance")).toBeVisible();
  if (section) {
    await page
      .locator(`.settings-nav button[data-section="${section}"]`)
      .click();
  }
}
async function closeAppearance(page) {
  await page.locator("#appearance-close").click();
}
test("current folder follows the note, navigation typography persists and reopening avoids rescans", async ({
  page,
}) => {
  await boot(
    page,
    "# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n\n**Strong** and *italic*.\n\n---\n\nText",
    true,
  );
  const file = page.locator('#tree .file[aria-current="page"]');
  await expect(file).toHaveText("Layout.md");
  const initial = await page.evaluate(() => window.mock.listCalls);
  await page.locator("#sidebar-toggle").click();
  await expect(page.locator("#sidebar")).toBeHidden();
  await page.locator("#sidebar-toggle").click();
  await expect(file).toBeVisible();
  expect(await page.evaluate(() => window.mock.listCalls)).toBe(initial);
  await openAppearance(page, "settings-appearance");
  await page.locator("#navigation-size").selectOption("11");
  await page.locator("#tab-size").selectOption("10");
  await closeAppearance(page);
  const values = await page.evaluate(() => {
    const style = (q) => getComputedStyle(document.querySelector(q));
    return {
      file: [style("#tree .file").fontSize, style("#tree summary").fontWeight],
      tab: style(".tab-label").fontSize,
      // The note's title has no fold control: its sections, from `##`.
      headings: [
        ...document.querySelectorAll(
          "#content :is(h1,h2,h3,h4,h5,h6):not(.note-title)",
        ),
      ].map((el) => {
        const rail = el.parentElement.querySelector(":scope > .section-rail");
        const fold = el.querySelector(".fold").getBoundingClientRect();
        return {
          size: parseFloat(getComputedStyle(el).fontSize),
          weight: getComputedStyle(el).fontWeight,
          alignment: Math.abs(
            rail.getBoundingClientRect().left +
              rail.getBoundingClientRect().width / 2 -
              (fold.left + fold.width / 2),
          ),
        };
      }),
      em: style("#content em").fontStyle,
    };
  });
  expect(values.file).toEqual(["11px", "400"]);
  expect(values.tab).toBe("10px");
  expect(values.em).toBe("italic");
  for (let i = 0; i < values.headings.length; i++) {
    expect(values.headings[i].weight).toBe("600");
    expect(values.headings[i].alignment).toBeLessThan(1);
    if (i)
      expect(values.headings[i].size).toBeLessThan(values.headings[i - 1].size);
  }
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(page.locator(".modes")).toHaveCSS("--mode-index", "1");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await page
      .locator(".modes")
      .evaluate((el) => getComputedStyle(el, "::before").transitionDuration),
  ).toBe("0s");
  await expect
    .poll(() =>
      page.evaluate(() => window.mock.session?.settings.navigationSize),
    )
    .toBe(11);
  await page.reload();
  await expect(page.locator("#tree .file")).toHaveCSS("font-size", "11px");
  await page.screenshot({ path: ".local/layout-v0111.png" });
});

for (const dpr of [1, 1.25, 1.5, 2]) {
  test.describe(`reading at device scale ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr });
    test("natural text spacing and boxed formulas have no vertical scrollbars", async ({
      page,
    }) => {
      await boot(
        page,
        String.raw`# 对应位置 Typography

对应的位置，普通中文 English **位置与对应 Strong**。

$$
\boxed{J(V)=V^{**}},
$$

$$
\boxed{\frac{\sum_{n=1}^{\infty}x_n}{\sqrt{1+x^2}}}
$$`,
      );
      await page.locator("#sidebar-toggle").click();
      await page.locator("#outline-toggle").click();
      await expect(page.locator(".dock:visible")).toHaveCount(0);
      for (const zoom of [80, 100, 150, 200]) {
        await openAppearance(page);
        await page.locator("#zoom-reset").click();
        for (let i = 0; i < Math.abs(zoom - 100) / 10; i++)
          await page.locator(zoom < 100 ? "#zoom-out" : "#zoom-in").click();
        await closeAppearance(page);
        const metrics = await page.evaluate(() => ({
          dpr: devicePixelRatio,
          spacing: getComputedStyle(document.querySelector("#content p"))
            .letterSpacing,
          weight: getComputedStyle(document.querySelector("#content p"))
            .fontWeight,
          variation: getComputedStyle(document.querySelector("#content p"))
            .fontVariationSettings,
          transform: getComputedStyle(document.querySelector("#content"))
            .transform,
          formulas: [...document.querySelectorAll(".math-block")].map((el) => {
            const box = el.getBoundingClientRect();
            const glyphs = el
              .querySelector(".katex-html")
              .getBoundingClientRect();
            return {
              vertical: getComputedStyle(el).overflowY,
              overflow: el.scrollWidth - el.clientWidth,
              insetTop: glyphs.top - box.top,
              insetBottom: box.bottom - glyphs.bottom,
            };
          }),
        }));
        expect(metrics.dpr).toBeCloseTo(dpr, 5);
        expect(metrics.spacing).toBe("normal");
        // Serif pairing: light auto reads at 400 across every scale.
        expect(metrics.weight).toBe("400");
        expect(metrics.variation).toBe("normal");
        expect(metrics.transform).toBe("none");
        for (const formula of metrics.formulas) {
          expect(formula.vertical).toBe("hidden");
          expect(formula.overflow).toBeLessThanOrEqual(1);
          expect(formula.insetTop).toBeGreaterThanOrEqual(0);
          expect(formula.insetBottom).toBeGreaterThanOrEqual(0);
        }
        if (zoom === 80)
          await page.screenshot({ path: `.local/reading-v019-dpr-${dpr}.png` });
      }
    });
  });
}

test("file actions, adjacent new tab, corner panels and reading controls stay grouped", async ({
  page,
}) => {
  await boot(page);
  await expect(page.locator(".document-tools > button")).toHaveCount(3);
  expect(
    await page
      .locator(".document-tools > button")
      .evaluateAll((els) => els.map((el) => el.id)),
  ).toEqual(["open", "save", "app-menu-toggle"]);
  await expect(
    page.locator("main > #panel-controls-left #sidebar-toggle"),
  ).toBeVisible();
  await expect(
    page.locator("main > #panel-controls-right #outline-toggle"),
  ).toBeVisible();
  await expect(page.locator(".reading-tools > button").last()).toHaveAttribute(
    "id",
    "weight",
  );
  await page.locator("#theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  for (const width of [1360, 640, 480]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.evaluate(() => {
      const tabs = document.querySelector("#tabs").getBoundingClientRect();
      const add = document.querySelector("#new").getBoundingClientRect();
      const bar = document.querySelector(".topbar");
      return {
        gap: add.left - tabs.right,
        excess: bar.scrollWidth - bar.clientWidth,
      };
    });
    expect(layout.gap).toBeLessThanOrEqual(5);
    expect(layout.excess).toBeLessThanOrEqual(1);
  }
});

test("sidebars animate in both directions and reduced motion disables transitions", async ({
  page,
}) => {
  await boot(page, longText);
  await expect
    .poll(() =>
      page.locator("#sidebar").evaluate((el) => el.getAnimations().length),
    )
    .toBe(0);
  const closing = await page.evaluate(async () => {
    const dock = document.querySelector("#sidebar");
    const width = dock.getBoundingClientRect().width;
    document.querySelector("#sidebar-toggle").click();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return {
      width,
      during: dock.getBoundingClientRect().width,
      animated: dock
        .getAnimations()
        .some((a) => a.transitionProperty === "transform"),
      widthAnimated: dock
        .getAnimations()
        .some((a) => a.transitionProperty === "width"),
    };
  });
  expect(closing.animated).toBe(true);
  expect(closing.during).toBe(0);
  expect(closing.widthAnimated).toBe(false);
  await expect(page.locator("#sidebar")).toBeHidden();
  const opening = await page.evaluate(async () => {
    const dock = document.querySelector("#sidebar");
    document.querySelector("#sidebar-toggle").click();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return dock
      .getAnimations()
      .some((a) => a.transitionProperty === "transform");
  });
  expect(opening).toBe(true);
  await expect
    .poll(() =>
      page.locator("#sidebar").evaluate((el) => el.getAnimations().length),
    )
    .toBe(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("#sidebar-toggle").click();
  await expect(page.locator("#sidebar")).toBeHidden();
  expect(
    await page.locator("#sidebar").evaluate((el) => el.getAnimations().length),
  ).toBe(0);
  await page
    .locator("#outline button")
    .filter({ hasText: "Section 30" })
    .click();
  await expect
    .poll(() =>
      page
        .locator("#reader")
        .evaluate((el) =>
          Math.abs(
            el.querySelector("#section-30").getBoundingClientRect().top -
              el.getBoundingClientRect().top -
              32,
          ),
        ),
    )
    .toBeLessThan(2);
});

test("ordinary prose has one weight across lists, quotes and tables at 80 percent", async ({
  page,
}) => {
  await boot(
    page,
    "# Reading\n\nRegular English 普通中文.\n\n- Regular English 普通中文.\n\n> Regular English 普通中文.\n\n| Column |\n| --- |\n| Regular English 普通中文. |\n\n**Strong emphasis 粗体** and $\\mathbf{v}+x$.",
  );
  await openAppearance(page);
  await page.locator("#zoom-out").click();
  await page.locator("#zoom-out").click();
  for (const typeface of ["serif", "balanced", "yahei", "classic", "book"]) {
    await page.locator("#typeface").selectOption(typeface);
    for (const weight of ["auto", "450", "500"]) {
      await page.locator("#text-weight").selectOption(weight);
      const styles = await page.evaluate(() =>
        [
          // Under the note's title, at the top level (no section).
          "#content > p",
          "#content li",
          "#content blockquote p",
          "#content td",
        ].map((selector) => {
          const s = getComputedStyle(document.querySelector(selector));
          return {
            weight: s.fontWeight,
            variation: s.fontVariationSettings,
            size: s.fontSize,
            family: s.fontFamily,
          };
        }),
      );
      for (const value of styles) expect(value).toEqual(styles[0]);
      const staticStack =
        typeface === "yahei" || typeface === "classic" || typeface === "book";
      const targetWeight =
        weight === "auto" ? (typeface === "serif" ? "400" : "450") : weight;
      expect(styles[0].weight).toBe(
        staticStack ? (weight === "500" ? "500" : "400") : targetWeight,
      );
    }
  }
  await page.locator("#reset-typography").click();
  await closeAppearance(page);
  await page.setViewportSize({ width: 640, height: 800 });
  await page.locator("#sidebar-toggle").click();
  await page.locator("#outline-toggle").click();
  const measure = await page.evaluate(() => {
    const content = document.querySelector("#content"),
      section = content.querySelector(":scope > p");
    return {
      width: section.getBoundingClientRect().width,
      padding: getComputedStyle(section).paddingLeft,
    };
  });
  expect(measure.width).toBeGreaterThanOrEqual(535);
  expect(measure.padding).toBe("0px");
  await page.screenshot({ path: ".local/reading-v018-80-percent.png" });
});

test("nested chapter rails, collapsed summaries and quiet reading rhythm", async ({
  page,
}) => {
  const source = String.raw`# Functional analysis

English and 中文 share a quiet reading surface.

## Weak convergence

> Banach 空间 \(V\) reflexive，当且仅当每个有界序列都存在弱收敛子列。

### A bounded sequence

1. **Weakly convergent sequence is bounded**

   \[
   u_n\rightharpoonup u\Longrightarrow\sup_n\|u_n\|<\infty.
   \]

2. **Reflexive space**

   \[
   V\simeq V^{**}.
   \]

---

Paragraph after the divider.

## Another chapter

Retained when the other chapter is folded.
`;
  await boot(page, source);
  const parent = page.locator(
    '.note-section[data-fold-key="weak-convergence"]',
  );
  const child = page.locator(
    '.note-section[data-fold-key="a-bounded-sequence"]',
  );
  // The `###` steps in from its `##` (a top-level section, under the
  // note's title).
  expect((await child.locator(":scope > h3").boundingBox()).x).toBeGreaterThan(
    (await parent.locator(":scope > h2").boundingBox()).x,
  );
  expect(
    await parent.evaluate((el) => [
      el.parentElement.id,
      getComputedStyle(el).paddingLeft,
    ]),
  ).toEqual(["content", "0px"]);
  const rail = parent.locator(":scope > .section-rail");
  const guide = (section) =>
    section
      .locator(":scope > .section-rail")
      .evaluate((el) => getComputedStyle(el, "::before").backgroundColor);
  const quiet = [await guide(parent), await guide(child)];
  const before = await parent.boundingBox();
  expect((await rail.boundingBox()).height).toBeCloseTo(before.height, 0);
  await rail.hover();
  expect((await parent.boundingBox()).height).toBeCloseTo(before.height, 0);
  // The section under the pointer is marked, and only the innermost one.
  await expect(parent).toHaveClass(/section-hover/);
  await expect(child).not.toHaveClass(/section-hover/);
  await expect.poll(() => guide(parent)).not.toBe(quiet[0]);
  await child.locator("p").first().hover();
  await expect(child).toHaveClass(/section-hover/);
  await expect(parent).not.toHaveClass(/section-hover/);
  await expect.poll(() => guide(child)).not.toBe(quiet[1]);
  await expect.poll(() => guide(parent)).toBe(quiet[0]);
  await rail.hover();
  await rail.click({ position: { x: 5, y: 60 } });
  await expect(parent).toHaveClass(/collapsed/);
  await expect(parent.locator(":scope > h2 > .section-summary")).toBeVisible();
  await expect(parent.locator(":scope > h2 > .fold")).toHaveText("▸");
  await expect(rail).toHaveAttribute("aria-expanded", "false");
  expect((await rail.boundingBox()).height).toBeLessThan(before.height / 2);
  await page.screenshot({ path: ".local/reading-v017-collapsed.png" });
  await rail.focus();
  await page.keyboard.press("Enter");
  await expect(parent).not.toHaveClass(/collapsed/);
  await expect(child).toBeVisible();
  await expect(page.locator("main > footer, #path, #progress")).toHaveCount(0);
  // The file's place shows on the card under its tab (tab-preview.spec.js).
  await page.getByRole("tab", { name: "Layout.md", exact: true }).hover();
  await expect(page.locator("#tab-preview .tab-preview-path")).toHaveText(
    "C:/synthetic/Layout.md",
  );
  await page.locator("#content").hover();
  const styles = await page.evaluate(() => {
    const q = (s) => document.querySelector(s),
      css = (s) => getComputedStyle(q(s));
    return {
      rule: q("#content hr").getBoundingClientRect().width,
      // Its parent's content box: a section body skipped from drawing
      // (offscreen-blocks.js) reaches into the gutter with its padding.
      parent: (() => {
        const parent = q("#content hr").parentElement,
          box = getComputedStyle(parent);
        return (
          parent.getBoundingClientRect().width -
          parseFloat(box.paddingLeft) -
          parseFloat(box.paddingRight)
        );
      })(),
      ruleHeight: css("#content hr").height,
      line: css("#content h2").borderBottomWidth,
      mathMargin: css("#content .katex-display").marginTop,
      paper: css("#reader").backgroundColor,
      filter: css("#content").filter,
      shadow: css("#content").textShadow,
      summaryHidden: css("#content .section-summary").display,
    };
  });
  expect(styles.rule / styles.parent).toBeCloseTo(1, 2);
  expect(styles.ruleHeight).toBe("1px");
  expect(styles.line).toBe("0px");
  expect(styles.mathMargin).toBe("0px");
  expect(styles.paper).toBe("rgb(245, 244, 240)");
  expect(styles.filter).toBe("none");
  expect(styles.shadow).toBe("none");
  expect(styles.summaryHidden).toBe("none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (theme) => (document.documentElement.dataset.theme = theme),
      theme,
    );
    await page.screenshot({ path: `.local/reading-v017-${theme}.png` });
  }
  await page.setViewportSize({ width: 480, height: 800 });
  await page.locator("#sidebar-toggle").click();
  await page.locator("#outline-toggle").click();
  await expect(child.locator(":scope > h3 > .fold")).toBeInViewport();
  await page.screenshot({ path: ".local/reading-v017-narrow.png" });
});

for (const deviceScaleFactor of [1, 1.25, 2]) {
  test.describe(`chapter marker polish at device scale ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor });
    test("arrow stays on the first-line centre and its guide starts below the node", async ({
      page,
    }) => {
      await boot(
        page,
        "# Chapter 章节\n\nBody.\n\n## Long heading with enough words to wrap across several lines in a narrow column\n\nBody.\n\n### Detail\n\nBody.\n\n#### Fourth\n\nBody.\n\n##### Fifth\n\nBody.\n\n###### Sixth\n\nBody.",
      );
      await page.setViewportSize({ width: 760, height: 900 });
      await page.locator("#sidebar-toggle").click();
      await page.locator("#outline-toggle").click();
      for (const theme of ["light", "dark"]) {
        for (const zoom of [50, 80, 100, 200]) {
          await page.evaluate(
            ({ theme, zoom }) => {
              document.documentElement.dataset.theme = theme;
              document.documentElement.style.setProperty(
                "--note-size",
                `${(16 * zoom) / 100}px`,
              );
            },
            { theme, zoom },
          );
          const measurements = await page
            .locator("#content .note-section")
            .evaluateAll((sections) =>
              sections.map((section) => {
                const heading = section.firstElementChild;
                const fold = heading.querySelector(".fold"),
                  node = fold.getBoundingClientRect();
                const rail = section.querySelector(":scope > .section-rail"),
                  box = rail.getBoundingClientRect();
                const guide = getComputedStyle(rail, "::before");
                return {
                  axis: Math.abs(
                    box.left +
                      parseFloat(guide.left) +
                      parseFloat(guide.width) / 2 -
                      (node.left + node.width / 2),
                  ),
                  baseline: Math.abs(
                    node.top +
                      node.height / 2 -
                      (heading.getBoundingClientRect().top +
                        parseFloat(getComputedStyle(heading).lineHeight) / 2),
                  ),
                  gap:
                    box.top + parseFloat(guide.top) - (node.top + node.height),
                  lineWidth: parseFloat(guide.width),
                };
              }),
            );
          for (const item of measurements) {
            expect(item.axis).toBeLessThan(0.1);
            expect(item.baseline).toBeLessThan(0.1);
            expect(item.gap).toBeGreaterThanOrEqual(-0.1);
            expect(item.lineWidth).toBe(1);
          }
        }
      }
      await page.evaluate(() =>
        document.documentElement.style.setProperty("--note-size", "16px"),
      );
      const fold = page.locator("#content .fold").first();
      await fold.hover();
      await page.screenshot({
        path: `.local/chapter-marker-${deviceScaleFactor}-expanded.png`,
      });
      await fold.click();
      await expect(fold).toHaveAttribute("aria-expanded", "false");
      const collapsedRail = page.locator("#content .section-rail").first();
      await expect
        .poll(() =>
          collapsedRail.evaluate(
            (el) => getComputedStyle(el, "::before").height,
          ),
        )
        .toBe("12px");
      await page.screenshot({
        path: `.local/chapter-marker-${deviceScaleFactor}-collapsed.png`,
      });
      await fold.focus();
      await page.keyboard.press("Enter");
      await expect(fold).toHaveAttribute("aria-expanded", "true");
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(
        await fold.evaluate(
          (el) => getComputedStyle(el, "::after").transitionDuration,
        ),
      ).toBe("0s");
    });
  });
}

test("half-screen widths keep the reader full width and toolbar reachable", async ({
  page,
}) => {
  // A section under the title: its fold control must stay on screen.
  await boot(page, typographyText + "\n## Section\n\nText.\n");
  for (const width of [680, 640, 512, 480]) {
    await page.setViewportSize({ width, height: 600 });
    // No sideways scrolling once the new width is laid out (the frame of
    // the resize itself may still hold the old one).
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      )
      .toBe(false);
    const layout = await page.evaluate(() => {
      const main = document.querySelector("main").getBoundingClientRect();
      return {
        mainWidth: main.width,
        left: getComputedStyle(document.querySelector("#sidebar")).position,
        right: getComputedStyle(document.querySelector("#right-sidebar"))
          .position,
        controls: [...document.querySelectorAll(".toolbar button")]
          .filter((el) => el.getClientRects().length)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, right: r.right };
          }),
      };
    });
    expect(layout.mainWidth).toBeGreaterThanOrEqual(width - 2);
    expect(layout.left).toBe("absolute");
    expect(layout.right).toBe("absolute");
    for (const box of layout.controls) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
  }
  await page.locator("#sidebar-toggle").click();
  await page.locator("#outline-toggle").click();
  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(page.locator("#right-sidebar")).toBeHidden();
  expect(
    (await page.locator("#content .fold").first().boundingBox()).x,
  ).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: ".local/half-screen-480.png" });
});

test("reset default typography restores defaults while preserving zoom-changed or non-typography settings", async ({
  page,
}) => {
  await boot(page);
  await openAppearance(page);
  await page.locator("#typeface").selectOption("classic");
  await page.locator("#text-weight").selectOption("350");
  await page.locator("#reading-style").selectOption("compact");
  await page.locator("#column-width").selectOption("window");
  for (let i = 0; i < 3; i++) await page.locator("#zoom-out").click();
  await page
    .locator('.settings-nav button[data-section="settings-reading"]')
    .click();
  await page.locator("#export-toc").uncheck();
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings))
    .toMatchObject({
      typeface: "classic",
      zoom: 70,
      weight: 350,
      readingStyle: "compact",
      columnWidth: "window",
      exportToc: false,
    });
  await page.reload();
  await openAppearance(page, "settings-reading");
  await expect(page.locator("#typeface")).toHaveValue("classic");
  await page.locator("#reset-typography").click();
  await expect(page.locator("#typeface")).toHaveValue("yahei");
  await expect(page.locator("#text-weight")).toHaveValue("auto");
  await expect(page.locator("#reading-style")).toHaveValue("standard");
  await expect(page.locator("#column-width")).toHaveValue("fixed");
  await expect(page.locator("#zoom-reset")).toHaveText("100%");
  await page
    .locator('.settings-nav button[data-section="settings-reading"]')
    .click();
  await expect(page.locator("#export-toc")).not.toBeChecked();
  await closeAppearance(page);
  await expect(page.locator("#content p").first()).toHaveCSS(
    "font-weight",
    "400",
  );
  await expect(page.locator("#content p").first()).toHaveCSS(
    "font-variation-settings",
    "normal",
  );
  await expect(page.locator("#content p").first()).toHaveCSS(
    "font-size",
    "18px",
  );
  await expect(page.locator("#content strong")).toHaveCSS("font-weight", "600");
  await expect(page.locator("#content .formula > .katex")).toHaveCSS(
    "font-weight",
    "400",
  );
  await expect(page.locator("#content .katex .mathbf").first()).toHaveCSS(
    "font-weight",
    "700",
  );
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings))
    .toMatchObject({
      typeface: "yahei",
      zoom: 100,
      weight: "auto",
      readingStyle: "standard",
      columnWidth: "fixed",
      exportToc: false,
    });
  await page.reload();
  await expect(page.locator("#content p").first()).toHaveCSS(
    "font-weight",
    "400",
  );
  await page.evaluate(() => document.fonts.ready);
  await openAppearance(page, "settings-reading");
  await page.locator("#text-weight").selectOption("400");
  await expect(page.locator("#content p").first()).toHaveCSS(
    "font-weight",
    "400",
  );
  await expect(page.locator("#content p").first()).toHaveCSS(
    "font-variation-settings",
    "normal",
  );
});

test("panel toggles follow the panel side and remain reachable when panels are hidden", async ({
  page,
}) => {
  await boot(page);
  await expect(
    page.locator("#panel-controls-left #sidebar-toggle"),
  ).toBeVisible();
  await expect(
    page.locator("#panel-controls-right #outline-toggle"),
  ).toBeVisible();
  await openAppearance(page, "settings-appearance");
  await page.locator("#library-placement").selectOption("right");
  await page.locator("#outline-placement").selectOption("left");
  await closeAppearance(page);
  await expect(
    page.locator("#panel-controls-right #sidebar-toggle"),
  ).toBeVisible();
  await expect(
    page.locator("#panel-controls-left #outline-toggle"),
  ).toBeVisible();
  await page.locator("#sidebar-toggle").click();
  await page.locator("#outline-toggle").click();
  await expect(page.locator("#library-panel")).toBeHidden();
  await expect(page.locator("#outline-panel")).toBeHidden();
  await expect(
    page.locator("#panel-controls-right #sidebar-toggle"),
  ).toBeVisible();
  await expect(
    page.locator("#panel-controls-left #outline-toggle"),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings))
    .toMatchObject({
      librarySide: "right",
      outlineSide: "left",
      sidebar: false,
      outline: false,
    });
  await page.reload();
  await expect(
    page.locator("#panel-controls-right #sidebar-toggle"),
  ).toBeVisible();
  await expect(
    page.locator("#panel-controls-left #outline-toggle"),
  ).toBeVisible();
  await page.locator("#sidebar-toggle").click();
  await expect(page.locator("#right-sidebar #library-panel")).toBeVisible();
});

test("document controls remain adjacent in the single tab row as sidebars change", async ({
  page,
}) => {
  await boot(page);
  const centered = async () => {
    const result = await page.evaluate(() => {
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      const modes = document.querySelector(".modes").getBoundingClientRect();
      const tools = document
        .querySelector(".reading-tools")
        .getBoundingClientRect();
      return {
        delta: tools.left - modes.right,
        fits: modes.top >= bar.top && modes.bottom <= bar.bottom,
        display: getComputedStyle(document.querySelector(".toolbar")).display,
      };
    });
    expect(result.display).toBe("flex");
    expect(result.fits).toBe(true);
    expect(result.delta).toBeLessThanOrEqual(8);
  };
  await centered();
  await page.locator("#sidebar-toggle").click();
  await centered();
  await page.locator("#outline-toggle").click();
  await centered();
  await page.setViewportSize({ width: 1000, height: 900 });
  await centered();
});

test("wide reading expands the measure, preserves the current paragraph and persists", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 1000 });
  await boot(page, longText);
  await expect(page.locator("#width-toggle")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  const expectedMeasure = 680;
  const expectedOuter = expectedMeasure + 80;
  const before = await page.locator("#content").boundingBox();
  expect(before.width).toBeCloseTo(expectedOuter, 0);
  const measure = await page.locator("#content").evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      left: parseFloat(style.paddingLeft),
      right: parseFloat(style.paddingRight),
      width:
        el.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight),
    };
  });
  expect(measure.left).toBe(32);
  expect(measure.right).toBe(48);
  expect(measure.width).toBeCloseTo(expectedMeasure, 0);
  await page.locator("#reader").evaluate((el) => {
    el.scrollTop +=
      el.querySelector("#section-30").getBoundingClientRect().top -
      el.getBoundingClientRect().top -
      32;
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
  await page.locator("#width-toggle").click();
  await expect(page.locator("#width-toggle")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect
    .poll(async () => (await page.locator("#content").boundingBox()).width)
    .toBeGreaterThan(before.width + 100);
  await expect.poll(delta).toBeLessThan(100);
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings.wide))
    .toBe(true);
  await page.reload();
  await expect(page.locator("#width-toggle")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect((await page.locator("#content").boundingBox()).width).toBeGreaterThan(
    before.width + 100,
  );
  await page.locator("#width-toggle").click();
  await expect(page.locator("#width-toggle")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect((await page.locator("#content").boundingBox()).width).toBeCloseTo(
    expectedOuter,
    0,
  );
});

test("settings keep zoom while the adjacent theme button is directly accessible", async ({
  page,
}) => {
  await boot(page);
  await expect(page.locator("#weight")).toHaveAttribute("aria-label", "设置");
  await expect(
    page.locator(".toolbar #zoom-in, .toolbar #zoom-out"),
  ).toHaveCount(0);
  await openAppearance(page);
  await expect(page.locator("#appearance #zoom-reset")).toHaveText("100%");
  for (let i = 0; i < 5; i++)
    await page.locator("#appearance #zoom-out").click();
  await expect(page.locator("#zoom-reset")).toHaveText("50%");
  await page.locator("#zoom-reset").click();
  await expect(page.locator("#zoom-reset")).toHaveText("100%");
  await page
    .locator('.settings-nav button[data-section="settings-appearance"]')
    .click();
  await page.locator("#color-theme").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#color-theme")).toHaveValue("dark");
  await closeAppearance(page);
  await expect(page.locator("#appearance")).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings.theme))
    .toBe("dark");
});

test("serif typography uses Source Serif with Noto Serif SC, JetBrains and the original inline math scale", async ({
  page,
}, testInfo) => {
  await boot(page, typographyText, false, { typeface: "serif" });
  const css = await page.evaluate(() => {
    const style = (query) => {
      const value = getComputedStyle(document.querySelector(query));
      return {
        family: value.fontFamily,
        size: parseFloat(value.fontSize),
        weight: value.fontWeight,
        variation: value.fontVariationSettings,
        lineHeight: parseFloat(value.lineHeight),
        spacing: value.letterSpacing,
      };
    };
    return {
      paragraph: style("#content p"),
      strong: style("#content strong"),
      math: style("#content .formula > .katex"),
      code: style("#content pre code"),
      boldMath: style("#content .katex .mathbf"),
    };
  });
  expect(css.paragraph.family).toContain("Marklore Serif Latin");
  expect(css.paragraph.family).toContain("Marklore Serif SC");
  expect(css.paragraph.size).toBe(16);
  expect(css.paragraph.weight).toBe("400");
  expect(css.paragraph.variation).toBe("normal");
  expect(css.paragraph.lineHeight / css.paragraph.size).toBeCloseTo(1.7, 2);
  expect(css.strong.weight).toBe("750");
  expect(css.strong.variation).toBe("normal");
  expect(css.math.size / css.paragraph.size).toBeCloseTo(0.96, 3);
  expect(css.math.family).toContain("KaTeX_Main");
  expect(css.boldMath.weight).toBe("700");
  expect(css.code.family).toContain("JetBrains Mono");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument"),
    evidence = {};
  for (const [name, selector] of Object.entries({
    prose: "#content p [data-text-from]",
    code: "#content pre code",
  })) {
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    evidence[name] = (
      await cdp.send("CSS.getPlatformFontsForNode", { nodeId })
    ).fonts;
  }
  await cdp.detach();
  await testInfo.attach("original-style-platform-fonts", {
    body: JSON.stringify(evidence, null, 2),
    contentType: "application/json",
  });
  console.log("Original-style actual fonts:", JSON.stringify(evidence));
  expect(
    evidence.prose.some(
      (font) => /Source Serif 4/.test(font.familyName) && font.isCustomFont,
    ),
  ).toBe(true);
  expect(
    evidence.code.some(
      (font) => /JetBrains Mono/.test(font.familyName) && font.isCustomFont,
    ),
  ).toBe(true);
  await page.screenshot({ path: ".local/visual-v013/serif-baseline.png" });
});
