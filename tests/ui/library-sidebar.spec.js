import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";

// The library sidebar as a quiet navigator: counts on closed rows, width,
// full titles of clipped rows, a focused folder, the keyboard and a preview
// on Ctrl+hover.
async function setup(page, { settings = {}, note = false } = {}) {
  await installFolio(page);
  await page.addInitScript(
    ({ settings, note: withNote }) => {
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
          incoming: withNote
            ? [
                {
                  id: "n1",
                  name: "第二章.md",
                  path: "C:/kb/第二章.md",
                  version: "1",
                  text: "# 第二章 连续\n\n" + "连续函数的性质。".repeat(80),
                },
              ]
            : [],
          restored: [],
          roots: [{ id: "r", name: "KB", path: KB }],
          settings: { sidebar: true, ...settings },
        }),
        previewChild: async (id, name) => {
          (window.mock.previewed ??= []).push(name);
          return {
            id: "p-" + name,
            name,
            path: "C:/kb/习题/" + name,
            text: "# " + name + "\n\n第一题的内容。",
          };
        },
        openChild: async (id, name) => {
          window.mock.opened = name;
          return {
            id: name,
            name,
            path: "C:/kb/" + name,
            version: "1",
            text: "# " + name,
          };
        },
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
    },
    { settings, note },
  );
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

test("the sidebar's width: dragged on its inner edge, on the 4 px grid, kept; keys and a double-click", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await setup(page);
  const sidebar = page.locator("#sidebar");
  const handle = page.getByRole("separator", { name: "调整侧栏宽度" });
  const width = () => sidebar.evaluate((el) => el.offsetWidth);
  expect(await width()).toBe(224);
  // An 8 px strip on the edge, its line shown while pointed at.
  const box = await handle.boundingBox();
  expect(box.width).toBe(8);
  expect(Math.abs(box.x + 4 - 224)).toBeLessThanOrEqual(1);
  await handle.hover();
  await expect
    .poll(() =>
      handle.evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("1");
  await page.mouse.down();
  await page.mouse.move(box.x + 4 + 87, 300, { steps: 4 });
  await page.mouse.up();
  expect(await width()).toBe(312);
  await expect
    .poll(() =>
      page.evaluate(() => window.mock.session?.settings?.sidebarWidth),
    )
    .toBe(312);
  // Never narrower than 180, never past 400.
  const at = await handle.boundingBox();
  await page.mouse.move(at.x + 4, 300);
  await page.mouse.down();
  await page.mouse.move(20, 300, { steps: 4 });
  await page.mouse.up();
  expect(await width()).toBe(180);
  await handle.focus();
  await page.keyboard.press("Shift+ArrowRight");
  expect(await width()).toBe(228);
  await page.keyboard.press("ArrowRight");
  expect(await width()).toBe(244);
  await expect(handle).toHaveAttribute("aria-valuenow", "244");
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight");
  expect(await width()).toBe(400);
  await handle.dblclick();
  expect(await width()).toBe(224);
  // A narrower window holds it to what leaves the reading area room.
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  expect(await width()).toBe(320);
  await page.setViewportSize({ width: 1000, height: 720 });
  await expect.poll(width).toBeLessThanOrEqual(1000 - 520);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(width).toBe(320);
});

test("widening the sidebar eats the blank margin first, held where the reading column would start to shrink", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page, { note: true });
  const prose = page.locator("#content");
  await expect(prose).toContainText("连续函数");
  const columnAt = await page.evaluate(() => {
    const el = document.querySelector("#content");
    const style = getComputedStyle(el);
    const pad =
      style.boxSizing === "content-box"
        ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        : 0;
    const full = parseFloat(style.maxWidth) + pad;
    const column = el.getBoundingClientRect().width;
    // Inside the reader's padding (the drawn scrollbar's gutter).
    const parent = getComputedStyle(el.parentElement);
    const room =
      el.parentElement.clientWidth -
      parseFloat(parent.paddingLeft) -
      parseFloat(parent.paddingRight);
    return (
      document.querySelector("#sidebar").offsetWidth +
      Math.max(0, room - column) -
      Math.max(0, full - column)
    );
  });
  expect(columnAt).toBeGreaterThan(232);
  expect(columnAt).toBeLessThan(400);
  const before = await prose.evaluate((el) => el.getBoundingClientRect().width);
  const box = await page
    .getByRole("separator", { name: "调整侧栏宽度" })
    .boundingBox();
  await page.mouse.move(box.x + 4, 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 4 + (columnAt - 224) + 6, 300, { steps: 5 });
  await page.mouse.up();
  const width = await page.locator("#sidebar").evaluate((el) => el.offsetWidth);
  expect(width).toBe(Math.floor(columnAt / 4) * 4);
  // The column kept its width.
  expect(
    await prose.evaluate((el) => el.getBoundingClientRect().width),
  ).toBeCloseTo(before, 0);
});

test("a row cut short shows its full title and where it is in the library; a row shown whole shows nothing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await setup(page);
  const tip = page.getByRole("tooltip");
  const long = tree(page).locator('button.file[data-name="第一章.md"]');
  const short = tree(page).locator('button.file[data-name="第二章.md"]');
  // No native tooltip with the drive path.
  await expect(long).not.toHaveAttribute("title", /.*/);
  await short.hover();
  await page.waitForTimeout(700);
  await expect(tip).toBeHidden();
  await long.hover();
  // Not at once: after half a second.
  await page.waitForTimeout(250);
  await expect(tip).toBeHidden();
  await expect(tip).toBeVisible();
  await expect(tip.locator(".tree-tip-title")).toHaveText(
    "第一章 实数与极限的严格定义及其在分析中的作用",
  );
  await expect(tip.locator(".tree-tip-path")).toHaveText("KB/第一章.md");
  await expect(long).toHaveAttribute("aria-describedby", "tree-tip");
  const look = await tip.evaluate((el) => {
    const style = getComputedStyle(el);
    const path = getComputedStyle(el.querySelector(".tree-tip-path"));
    return [style.fontSize, style.maxWidth, style.borderRadius, path.fontSize];
  });
  expect(look).toEqual(["12px", "360px", "8px", "11px"]);
  // Below the row, 8 px from it.
  const [row, at] = [await long.boundingBox(), await tip.boundingBox()];
  expect(Math.round(at.y - (row.y + row.height))).toBe(8);
  // Gone on leaving, and on a key.
  await page.mouse.move(900, 400);
  await expect(tip).toBeHidden();
  await long.hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Shift");
  await expect(tip).toBeHidden();
  // At once on keyboard focus.
  await short.focus();
  await page.keyboard.press("ArrowDown");
  await page.mouse.move(900, 400);
  await long.focus();
  await expect(tip).toBeVisible();
  await long.blur();
  await expect(tip).toBeHidden();
});

test("the tree by keyboard: up and down, right opens or goes in, left closes or goes up, Enter opens", async ({
  page,
}) => {
  await setup(page);
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el.matches("summary")
        ? "folder:" + el.parentElement.dataset.name
        : el.dataset.name || el.className;
    });
  await page.locator("#file-filter").focus();
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toBe("folder:KB");
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toBe("_目录.md");
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toBe("第一章.md");
  // A note with sub-pages: ← folds them, → unfolds, → again goes in.
  await page.keyboard.press("ArrowLeft");
  const chapter = tree(page).locator(".page", {
    has: page.locator('button.file[data-name="第一章.md"]'),
  });
  await expect(chapter).toHaveClass(/closed/);
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toBe("第二章.md");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await expect(chapter).not.toHaveClass(/closed/);
  await page.keyboard.press("ArrowRight");
  expect(await focused()).toBe("1.1.md");
  await page.keyboard.press("ArrowRight");
  expect(await focused()).toBe("1.2.md");
  // ← on a row without anything open goes to the row it is under.
  await page.keyboard.press("ArrowLeft");
  expect(await focused()).toBe("1.1.md");
  await page.keyboard.press("ArrowLeft");
  await expect(
    tree(page).locator(".page", {
      has: page.locator(':scope > .page-row > button.file[data-name="1.1.md"]'),
    }),
  ).toHaveClass(/closed/);
  await page.keyboard.press("ArrowLeft");
  expect(await focused()).toBe("第一章.md");
  // A folder: → opens it, → goes in; ← back up, ← closes.
  await page.keyboard.press("End");
  expect(await focused()).toBe("folder:习题");
  await page.keyboard.press("ArrowRight");
  await expect(tree(page).getByText("习题一")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  expect(await focused()).toBe("1.md");
  await page.keyboard.press("ArrowLeft");
  expect(await focused()).toBe("folder:习题");
  await page.keyboard.press("ArrowLeft");
  await expect(tree(page).getByText("习题一")).toBeHidden();
  await page.keyboard.press("Home");
  expect(await focused()).toBe("folder:KB");
  // Enter opens a note.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toBe("第二章.md");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.mock.opened))
    .toBe("第二章.md");
});

test("focusing a folder shows only its entries under a row leading back; search still covers the library", async ({
  page,
}) => {
  await setup(page);
  const folder = folderRow(page, "习题");
  await folder.click({ button: "right" });
  await page
    .locator("#context")
    .getByRole("menuitem", { name: "聚焦此文件夹" })
    .click();
  const head = page.locator("#tree-focus");
  await expect(head).toBeVisible();
  await expect(head).toHaveText("习题");
  await expect(head).toHaveAccessibleName(/返回整个笔记库/);
  expect(
    await head.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(31.5);
  // Only its entries, from the left edge; the library's rows are gone.
  await expect(tree(page).getByText("习题一")).toBeVisible();
  await expect(tree(page).getByText("第二章 连续")).toHaveCount(0);
  const [entry, filter] = await page.evaluate(() => [
    document
      .querySelector('#tree button.file[data-name="1.md"]')
      .getBoundingClientRect().left,
    document.querySelector("#file-filter").getBoundingClientRect().left,
  ]);
  expect(entry - filter).toBeLessThan(30);
  // ↑ from the first entry reaches the row above; Esc goes back.
  await tree(page).locator('button.file[data-name="1.md"]').focus();
  await page.keyboard.press("ArrowUp");
  await expect(head).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(head).toBeHidden();
  await expect(tree(page).getByText("第二章 连续")).toBeVisible();
  await expect(folder).toBeFocused();
  // Ctrl+Shift+. on a folder row; Alt+← leaves it without going back in
  // the reading history; a click on the row above too.
  await page.keyboard.press("Control+Shift+Period");
  await expect(head).toBeVisible();
  await tree(page).locator('button.file[data-name="2.md"]').focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(head).toBeHidden();
  await folder.focus();
  await page.keyboard.press("Control+Shift+Period");
  await expect(head).toBeVisible();
  await page.locator("#file-filter").fill("习题");
  await expect(head).toBeVisible();
  await page.locator("#file-filter").fill("");
  await expect(tree(page).getByText("习题一")).toBeVisible();
  await head.click();
  await expect(head).toBeHidden();
  await expect(tree(page).getByText("第二章 连续")).toBeVisible();
});

test("Ctrl held on a note row previews it beside the sidebar; without Ctrl nothing pops up, and nothing opens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await setup(page);
  await folderRow(page, "习题").click();
  const row = tree(page).locator('button.file[data-name="1.md"]');
  const card = page.locator("#link-preview");
  await row.hover();
  await page.waitForTimeout(900);
  await expect(card).toBeHidden();
  await page.mouse.move(900, 400);
  await page.keyboard.down("Control");
  await row.hover();
  await page.waitForTimeout(120);
  await expect(card).toBeHidden();
  await expect(card).toBeVisible();
  await expect(card.locator("article")).toContainText("第一题的内容");
  await expect(page.locator("#tree-tip")).toBeHidden();
  const [sidebar, at] = await page.evaluate(() => [
    document.querySelector("#sidebar").getBoundingClientRect().right,
    document.querySelector("#link-preview").getBoundingClientRect().left,
  ]);
  expect(Math.round(at - sidebar)).toBe(8);
  await page.keyboard.up("Control");
  // Passive: no tab, no note opened.
  expect(await page.evaluate(() => window.mock.opened)).toBeUndefined();
  await expect(page.getByRole("tab")).toHaveCount(0);
  // The pointer can move into the card; leaving both closes it.
  const box = await card.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 60, { steps: 3 });
  await page.waitForTimeout(400);
  await expect(card).toBeVisible();
  await page.mouse.move(1200, 700);
  await expect(card).toBeHidden();
});
