import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";

// The library sidebar as a quiet navigator: counts on closed rows, width,
// full titles of clipped rows, a focused folder, the keyboard and a preview
// on Ctrl+hover.
async function setup(page, { settings = {} } = {}) {
  await installFolio(page);
  await page.addInitScript((settings) => {
    const note = (folder, parent, name, extra = {}) => ({
      name,
      path: folder + "/" + name,
      parent,
      directory: false,
      ...extra,
    });
    const KB = "C:/kb",
      EX = "C:/kb/习题";
    window.mock = { lists: [] };
    window.folio = folioTest.mock({
      ready: async () => ({
        incoming: [],
        restored: [],
        roots: [{ id: "r", name: "KB", path: KB }],
        settings: { sidebar: true, ...settings },
      }),
      list: async (id) => {
        window.mock.lists.push(id);
        return id === "ex"
          ? [
              note(EX, "ex", "1.md", { title: "习题一" }),
              note(EX, "ex", "2.md", { title: "习题二" }),
              note(EX, "ex", "3.md", { title: "习题三" }),
            ]
          : [
              note(KB, "r", "_目录.md", { index: true }),
              note(KB, "r", "第一章.md", {
                listed: true,
                depth: 0,
                title: "第一章 实数与极限的严格定义及其在分析中的作用",
              }),
              note(KB, "r", "1.1.md", { listed: true, depth: 1 }),
              note(KB, "r", "1.2.md", { listed: true, depth: 2 }),
              note(KB, "r", "第二章.md", {
                listed: true,
                depth: 0,
                title: "第二章 连续",
              }),
              {
                id: "ex",
                name: "习题",
                path: EX,
                parent: "r",
                directory: true,
                listed: true,
                depth: 0,
              },
            ];
      },
    });
  }, settings);
  await page.goto("/");
  await expect(tree(page).locator("button.file").first()).toBeVisible();
}
const tree = (page) => page.locator("#tree");
const folderRow = (page, name) =>
  tree(page).locator("details.folder > summary", { hasText: name }).first();
const afterText = (locator) =>
  locator.evaluate((el) =>
    getComputedStyle(el, "::after").content.replace(/^"|"$/g, ""),
  );

test("a closed folder listed before, and a closed note with sub-pages, show how many entries", async ({
  page,
}) => {
  await setup(page);
  const folder = folderRow(page, "习题");
  // Never listed: no count, and nothing is read for one.
  expect(await afterText(folder)).toBe("none");
  expect(await page.evaluate(() => window.mock.lists)).not.toContain("ex");
  await folder.click();
  await expect(tree(page).getByText("习题二")).toBeVisible();
  expect(await afterText(folder)).toBe("none");
  await folder.click();
  expect(await afterText(folder)).toBe("3");
  // Right-aligned, small and quiet.
  const style = await folder.evaluate((el) => {
    const after = getComputedStyle(el, "::after");
    const box = el.getBoundingClientRect();
    return {
      size: after.fontSize,
      numbers: after.fontVariantNumeric,
      right: box.right - parseFloat(after.right),
      rowRight: box.right,
    };
  });
  expect(style.size).toBe("11px");
  expect(style.numbers).toBe("tabular-nums");
  expect(style.rowRight - style.right).toBeLessThan(10);
  // A note with sub-pages: the count of all pages under it when folded.
  const pageRow = tree(page).locator(".page-row", {
    has: page.locator('button.file[data-name="第一章.md"]'),
  });
  expect(await afterText(pageRow)).toBe("none");
  await pageRow.locator(".page-twisty").click();
  expect(await afterText(pageRow)).toBe("2");
});
