import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";

async function boot(page, settings = {}) {
  await installFolio(page);
  await page.addInitScript((settings) => {
    window.folio = folioTest.mock({
      ready: async () => ({
        incoming: [
          {
            id: "n",
            name: "A.md",
            path: "C:/s/A.md",
            version: "1",
            text: "# A\n\nText.\n",
          },
        ],
        restored: [],
        roots: [],
        settings,
      }),
    });
  }, settings);
  await page.goto("/");
  await page.locator("#weight").click();
  await expect(page.locator("#appearance")).toBeVisible();
}

test("shows one settings page at a time, fixed dialog size, aria-current='page', and scrolls to top on switch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  const dialog = page.locator("#appearance");
  const pane = dialog.locator(".settings-pane");
  const nav = dialog.locator(".settings-nav");

  const startBox = await dialog.boundingBox();
  expect(startBox.width).toBeCloseTo(640, 0);
  expect(startBox.height).toBeCloseTo(520, 0);

  // Only Appearance & layout is visible; inactive fieldsets carry hidden and are out of tab order.
  await expect(pane.locator("> fieldset:not([hidden])")).toHaveCount(1);
  await expect(dialog.locator("#settings-appearance")).toBeVisible();
  await expect(dialog.locator("#settings-navigation")).toHaveAttribute(
    "hidden",
    "",
  );
  await expect(nav.locator('[aria-current="page"]')).toHaveText("外观与布局");
  await expect(
    dialog.locator("#settings-appearance .settings-page-desc"),
  ).not.toBeEmpty();

  const tabbableIds = await page.evaluate(() => {
    const els = [
      ...document.querySelectorAll(
        "#appearance button, #appearance input, #appearance select, #appearance textarea",
      ),
    ];
    return els
      .filter((el) => el.offsetParent !== null && !el.closest("[hidden]"))
      .map((el) => el.id || el.textContent.trim());
  });
  expect(tabbableIds).not.toContain("export-toc");
  expect(tabbableIds).not.toContain("smooth-scroll");

  // Scroll down on a tall page, then switch to a short page and verify scrollTop resets and box stays 640x520.
  await nav.getByRole("button", { name: "阅读与排版" }).click();
  if (process.env.VITE_TYPO_LAB === "1") {
    await expect(
      dialog.locator("#settings-reading #typo-lab-open"),
    ).toBeVisible();
  }
  await pane.evaluate((el) => (el.scrollTop = 120));
  await nav.getByRole("button", { name: "导航与文件" }).click();
  await expect(pane.locator("> fieldset:not([hidden])")).toHaveCount(1);
  await expect(dialog.locator("#settings-navigation")).toBeVisible();
  await expect(dialog.locator("#settings-reading")).toHaveAttribute(
    "hidden",
    "",
  );
  await expect(nav.locator('[aria-current="page"]')).toHaveText("导航与文件");
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);

  const shortBox = await dialog.boundingBox();
  expect(Math.abs(shortBox.width - startBox.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(shortBox.height - startBox.height)).toBeLessThanOrEqual(1);
});

test("supports keyboard navigation (ArrowUp/Down, Enter/Space, Ctrl+PageUp/Down) and Esc close", async ({
  page,
}) => {
  await boot(page);
  const dialog = page.locator("#appearance");
  const nav = dialog.locator(".settings-nav");

  // Up/Down move focus across visible nav buttons; Enter / Space open that page.
  const firstNav = nav.locator("button:not([hidden])").first();
  await firstNav.focus();
  await page.keyboard.press("ArrowDown");
  await expect(nav.locator("button:not([hidden])").nth(1)).toBeFocused();
  // Moving focus alone does not switch the open page until Enter/Space.
  await expect(dialog.locator("#settings-appearance")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dialog.locator("#settings-reading")).toBeVisible();
  await expect(nav.locator('[aria-current="page"]')).toHaveText("阅读与排版");

  await page.keyboard.press("ArrowDown");
  await expect(nav.locator("button:not([hidden])").nth(2)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(dialog.locator("#settings-editing")).toBeVisible();

  await page.keyboard.press("ArrowUp");
  await expect(nav.locator("button:not([hidden])").nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.locator("#settings-reading")).toBeVisible();

  // Ctrl+PageDown / PageUp work even when focus is on a control inside the pane.
  await dialog.locator("#typeface").focus();
  await expect(dialog.locator("#typeface")).toBeFocused();
  await page.keyboard.press("Control+PageDown");
  await expect(dialog.locator("#settings-editing")).toBeVisible();
  await expect(nav.locator('[aria-current="page"]')).toHaveText("编辑");

  await page.keyboard.press("Control+PageUp");
  await expect(dialog.locator("#settings-reading")).toBeVisible();
  await expect(nav.locator('[aria-current="page"]')).toHaveText("阅读与排版");

  // Esc closes whether focus is in pane control or search input.
  await dialog.locator("#settings-search").focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("remembers the last opened settings page across close and reload", async ({
  page,
}) => {
  await boot(page);
  const dialog = page.locator("#appearance");
  await dialog
    .locator('.settings-nav button[data-section="settings-editing"]')
    .click();
  await expect(dialog.locator("#settings-editing")).toBeVisible();

  await dialog.locator("#appearance-close").click();
  await expect(dialog).toBeHidden();

  await page.locator("#weight").click();
  await expect(dialog.locator("#settings-editing")).toBeVisible();
  await expect(
    dialog.locator('.settings-nav [aria-current="page"]'),
  ).toHaveText("编辑");

  await page.reload();
  await page.locator("#weight").click();
  await expect(dialog.locator("#settings-editing")).toBeVisible();
  await expect(
    dialog.locator('.settings-nav [aria-current="page"]'),
  ).toHaveText("编辑");
});

test("cross-page search groups matches by page, restores previous page on clear, and opens + highlights clicked row", async ({
  page,
}) => {
  await boot(page);
  const dialog = page.locator("#appearance");
  const search = dialog.locator("#settings-search");
  const results = dialog.locator("#settings-search-results");

  await expect(search).toHaveAttribute("placeholder", "搜索设置");
  // Start on 导航与文件 so we verify clearing search returns to 导航与文件.
  await dialog
    .locator('.settings-nav button[data-section="settings-navigation"]')
    .click();
  await expect(dialog.locator("#settings-navigation")).toBeVisible();

  // Case-insensitive match against note text inside collapsed 高级 group on 阅读与排版 (CommonMark).
  await search.fill("commonmark");
  await expect(results).toBeVisible();
  await expect(dialog.locator("#settings-navigation")).toBeHidden();
  await expect(results.locator(".settings-search-group-title")).toHaveText([
    "阅读与排版",
  ]);
  await expect(results.locator(".settings-search-item")).toContainText(
    "中文旁的粗体与斜体",
  );
  expect(
    await dialog
      .locator(".settings-pane")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(0);

  // Clearing returns to the page that was open (导航与文件).
  await search.fill("");
  await expect(results).toBeHidden();
  await expect(dialog.locator("#settings-navigation")).toBeVisible();
  await expect(
    dialog.locator('.settings-nav [aria-current="page"]'),
  ).toHaveText("导航与文件");

  // Search Chinese substring across another page (reading) and auto-open its collapsed group.
  await search.fill("commonmark");
  await results.locator(".settings-search-item").first().click();

  await expect(results).toBeHidden();
  await expect(search).toHaveValue("");
  await expect(dialog.locator("#settings-reading")).toBeVisible();
  await expect(
    dialog.locator('.settings-nav [aria-current="page"]'),
  ).toHaveText("阅读与排版");
  await expect(dialog.locator("#reading-advanced-group")).toHaveAttribute(
    "open",
    "",
  );
  await expect(
    dialog.locator("#settings-reading .setting.setting-highlight"),
  ).toContainText("中文旁的粗体与斜体");
});

test("lists all 6 pages in order when desktop APIs are available and maps legacy section aliases", async ({
  page,
}) => {
  await installFolio(page);
  await page.addInitScript(() => {
    window.folio = folioTest.mock({
      desktopStatus: async () => ({
        closeToTray: false,
        startup: false,
        supported: true,
        trayAvailable: true,
        executable: "D:\\Marklore.exe",
        defaults: [],
      }),
      desktopAction: async () => ({
        closeToTray: false,
        startup: false,
        supported: true,
        trayAvailable: true,
        executable: "D:\\Marklore.exe",
        defaults: [],
      }),
      aiSetup: async () => ({
        command: "marklore.exe",
        args: ["--mcp"],
        env: {},
      }),
      aiConnections: async () => [],
      textRendering: async () => ({
        mode: "auto",
        effective: "subpixel",
        scale: 1,
      }),
      setTextRendering: async (mode) => ({
        mode,
        effective: "subpixel",
        scale: 1,
      }),
    });
  });
  await page.goto("/");
  await page.locator("#weight").click();
  const dialog = page.locator("#appearance");
  await expect(dialog).toBeVisible();

  await expect(dialog.locator(".settings-nav button:not([hidden])")).toHaveText(
    ["外观与布局", "阅读与排版", "编辑", "导航与文件", "AI 助手", "系统与更新"],
  );

  // Search synonyms ("批注", "表格", "抗锯齿") hit moved/collapsed rows and auto-open collapsed groups.
  const search = dialog.locator("#settings-search");
  const results = dialog.locator("#settings-search-results");
  await search.fill("批注");
  await expect(results.locator(".settings-search-item")).toContainText([
    "阅读模式划选格式栏",
  ]);
  await search.fill("表格");
  await expect(results.locator(".settings-search-item")).toContainText([
    "表格风格",
    "表格宽度",
  ]);
  await search.fill("抗锯齿");
  await expect(results.locator(".settings-search-item")).toContainText([
    "文字渲染",
  ]);
  await results.locator(".settings-search-item").first().click();
  await expect(dialog.locator("#settings-appearance")).toBeVisible();
  await expect(dialog.locator("#appearance-advanced-group")).toHaveAttribute(
    "open",
    "",
  );
  await expect(dialog.locator("#text-rendering")).toBeVisible();

  // Legacy section aliases still open the target page.
  for (const [alias, expectedPage] of [
    ["settings-theme", "settings-appearance"],
    ["settings-layout", "settings-appearance"],
    ["settings-tables", "settings-reading"],
    ["settings-annotation", "settings-reading"],
    ["settings-export", "settings-reading"],
    ["desktop-settings", "settings-system"],
  ]) {
    await page.evaluate(
      (id) =>
        document
          .getElementById("appearance")
          .dispatchEvent(new CustomEvent("folio:open-section", { detail: id })),
      alias,
    );
    await expect(dialog.locator("#" + expectedPage)).toBeVisible();
  }
});

test("dependent rows disable with notes while keeping stored values when their parent turns off", async ({
  page,
}) => {
  await boot(page, {
    richEdit: true,
    typeMarkdown: false,
    editSplit: true,
    outline: true,
    outlineAnchors: "all",
  });
  const dialog = page.locator("#appearance");

  // Editing page: literal-typing and edit-split depend on rich-edit.
  await dialog
    .locator('.settings-nav button[data-section="settings-editing"]')
    .click();
  const richEdit = dialog.locator("#rich-edit");
  const literalTyping = dialog.locator("#literal-typing");
  const editSplit = dialog.locator("#edit-split");
  await expect(richEdit).toBeChecked();
  await expect(literalTyping).toBeEnabled();
  await expect(literalTyping).toBeChecked();
  await expect(editSplit).toBeEnabled();
  await expect(editSplit).toBeChecked();
  await expect(dialog.locator("#literal-typing-row")).toHaveClass(
    /setting-child/,
  );
  await expect(dialog.locator("#edit-split-row")).toHaveClass(/setting-child/);

  await richEdit.uncheck();
  await expect(literalTyping).toBeDisabled();
  await expect(literalTyping).toBeChecked();
  await expect(editSplit).toBeDisabled();
  await expect(editSplit).toBeChecked();
  await expect(dialog.locator("#literal-typing-note")).toContainText(
    "当前保留已存选项",
  );
  await expect(dialog.locator("#edit-split-note")).toContainText(
    "当前保留已存选项",
  );
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.settings))
    .toMatchObject({ richEdit: false, typeMarkdown: false, editSplit: true });

  await richEdit.check();
  await expect(literalTyping).toBeEnabled();
  await expect(literalTyping).toBeChecked();
  await expect(editSplit).toBeEnabled();
  await expect(editSplit).toBeChecked();

  // Cross-page hard dep: outline-anchors disables when outline-placement is hidden.
  await dialog
    .locator('.settings-nav button[data-section="settings-appearance"]')
    .click();
  await dialog.locator("#outline-placement").selectOption("hidden");
  await dialog
    .locator('.settings-nav button[data-section="settings-navigation"]')
    .click();
  const outlineAnchors = dialog.locator("#outline-anchors");
  await expect(outlineAnchors).toBeDisabled();
  await expect(outlineAnchors).toHaveValue("all");
  await expect(dialog.locator("#outline-anchors-note")).toContainText(
    "当前保留已存选项",
  );
  await dialog
    .locator('.settings-nav button[data-section="settings-appearance"]')
    .click();
  await dialog.locator("#outline-placement").selectOption("right");
  await dialog
    .locator('.settings-nav button[data-section="settings-navigation"]')
    .click();
  await expect(outlineAnchors).toBeEnabled();
  await expect(outlineAnchors).toHaveValue("all");
});

test.describe("English settings pages", () => {
  test.use({ locale: "en-US" });

  test("translated settings pages and search work cleanly in English", async ({
    page,
  }) => {
    await boot(page, { language: "en" });
    const dialog = page.locator("#appearance");
    await expect(dialog.locator("#settings-search")).toHaveAttribute(
      "placeholder",
      "Search settings",
    );
    await expect(
      dialog.locator('.settings-nav [aria-current="page"]'),
    ).toHaveText("Appearance & layout");
    // No Chinese characters should leak in visible nav items or open page copy
    // (aside from the native "中文" option in #interface-language).
    const navText = await dialog.locator(".settings-nav").innerText();
    expect(navText).not.toMatch(/[\u3400-\u9fff]/);
    const pageText = await dialog
      .locator("#settings-appearance")
      .evaluate((el) => {
        const clone = el.cloneNode(true);
        for (const opt of clone.querySelectorAll("#interface-language option"))
          opt.remove();
        return clone.innerText;
      });
    expect(pageText).not.toMatch(/[\u3400-\u9fff]/);
    await dialog.locator("#settings-search").fill("smooth scroll");
    await expect(
      dialog.locator("#settings-search-results .settings-search-group-title"),
    ).toHaveText(["Reading & typography"]);
    await dialog.locator("#settings-search").fill("");
    await expect(dialog.locator("#settings-appearance")).toBeVisible();
  });
});
