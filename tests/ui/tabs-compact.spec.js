import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";

// Many tabs in a strip narrower than a browser's: they shrink almost to a
// circle, showing as much of their name as fits; the current one stays
// readable, and a group is labelled by a small pill as wide as its name.
async function boot(page, count = 22, width = 1280) {
  await page.setViewportSize({ width, height: 400 });
  await installFolio(page);
  await page.addInitScript((count) => {
    const doc = (id, name, groupId) => ({
      id,
      name: name + ".md",
      fileId: id,
      groupId,
      mode: "read",
      document: {
        id,
        name: name + ".md",
        path: "C:/s/" + name + ".md",
        version: "1",
        text: "# " + name + "\n",
      },
    });
    const names =
      "傅里叶 卷积 采样 拉普拉斯 阅读 概率 线性 实验 论文 参考 会议 待办 Week3 Homework 复习 草稿 数据 图表 附录 摘要 引言 方法".split(
        " ",
      );
    window.folio = folioTest.mock({
      ready: async () => ({
        incoming: [],
        restored: names
          .slice(0, count)
          .map((n, i) => doc("d" + i, n, i < 3 ? "g1" : i < 5 ? "g2" : null)),
        roots: [],
        active: "d5",
        settings: {
          sidebar: false,
          tabGroups: [
            { id: "g1", name: "信号处理", color: "green" },
            { id: "g2", name: "TA", color: "blue", collapsed: true },
          ],
        },
      }),
    });
  }, count);
  await page.goto("/");
  await page.locator("#tabs .tab").first().waitFor();
}
const tab = (page, name) =>
  page.locator("#tabs .tab").filter({ has: page.getByRole("tab", { name }) });

const look = (locator) =>
  locator.evaluate((el) => {
    const label = el.querySelector(".tab-label");
    return {
      width: el.getBoundingClientRect().width,
      initial: getComputedStyle(label, "::before").content,
      close: getComputedStyle(el.querySelector(".tab-close")).display,
      ext: getComputedStyle(label.querySelector(".tab-ext")).display,
      clip: getComputedStyle(label).textOverflow,
    };
  });

test("a narrow tab shows as much of its name as fits, without the extension", async ({
  page,
}) => {
  await boot(page, 14);
  const narrow = tab(page, "线性.md");
  const seen = await look(narrow);
  expect(seen.width).toBeLessThan(84);
  expect(seen.width).toBeGreaterThan(40);
  expect(seen.close).toBe("none");
  expect(seen.ext).toBe("none");
  expect(seen.clip).toBe("clip");
  expect(seen.initial).toBe("none");
  await expect(narrow.getByRole("tab")).toHaveText("线性.md");
});

test("crowded tabs shrink to their first character; all fit; the current one is readable", async ({
  page,
}) => {
  await boot(page, 22);
  await expect(page.locator(".topbar")).not.toHaveAttribute(
    "data-overflow",
    "true",
  );
  const narrow = tab(page, "线性.md");
  const seen = await look(narrow);
  expect(seen.width).toBeLessThanOrEqual(34);
  expect(seen.width).toBeGreaterThanOrEqual(28);
  expect(seen.initial).toBe('"线"');
  expect(seen.close).toBe("none");
  // The full name is still what assistive technology and the card under the
  // tab get.
  await expect(narrow.getByRole("tab")).toHaveAttribute(
    "aria-label",
    "线性.md",
  );
  await narrow.hover();
  await expect(page.locator("#tab-preview .tab-preview-name")).toHaveText(
    "线性.md",
  );
  await expect(page.locator("#tab-preview .tab-preview-path")).toHaveText(
    "C:/s/线性.md",
  );
  await page.locator("#content").hover();
  const current = await tab(page, "概率.md").evaluate(
    (el) => el.getBoundingClientRect().width,
  );
  expect(current).toBeGreaterThanOrEqual(100);
});

test("a group's label is a pill as wide as its name; a count only if chosen", async ({
  page,
}) => {
  await boot(page, 8);
  const pill = page.locator(".tab-group").first();
  await expect(pill).toHaveText("信号处理");
  const box = await pill.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      t = document.querySelector("#tabs .tab").getBoundingClientRect();
    return {
      height: r.height,
      tab: t.height,
      width: r.width,
      text: el.scrollWidth,
    };
  });
  expect(box.height).toBeLessThan(box.tab);
  expect(box.width).toBeLessThanOrEqual(box.text + 1);
  // Folded, it shows just its name; the count is in the tooltip, and on
  // the pill only when Settings asks for it.
  const folded = page.locator(".tab-group").nth(1);
  await expect(folded).toHaveText("TA");
  await expect(folded).toHaveAttribute("title", /2 篇/);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page
    .locator('.settings-nav button[data-section="settings-appearance"]')
    .click();
  await page.locator("#group-counts").check();
  await expect(folded).toHaveText("TA · 2");
  await page.locator("#group-counts").uncheck();
  await expect(folded).toHaveText("TA");
});

test("folding slides the tabs (transform only) and redraws the group line after", async ({
  page,
}) => {
  test.skip(
    test.info().project.name === "reduced-motion",
    "no animation with reduced motion",
  );
  await boot(page, 12);
  const pill = page.locator(".tab-group").first();
  const line = () =>
    page.evaluate(
      () => document.querySelectorAll(".tab-group-lines path").length,
    );
  expect(await line()).toBe(1);
  // The animations a fold starts animate positions, never widths.
  const properties = await pill.evaluate((el) => {
    el.click();
    return [
      ...new Set(
        document
          .getAnimations()
          .filter((a) => a.effect.target?.closest?.("#tabs"))
          .flatMap((a) => a.effect.getKeyframes())
          .flatMap((frame) => Object.keys(frame))
          .filter(
            (key) =>
              !["offset", "easing", "composite", "computedOffset"].includes(
                key,
              ),
          ),
      ),
    ].sort();
  });
  expect(properties).toEqual(
    ["opacity", "transform"].filter((p) => properties.includes(p)),
  );
  expect(properties).toContain("transform");
  await expect(pill).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((a) => a.effect.target?.closest?.("#tabs")).length,
      ),
    )
    .toBe(0);
  // Folded, the group has no line; unfolded, it has it again.
  expect(await line()).toBe(0);
  await pill.click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((a) => a.effect.target?.closest?.("#tabs")).length,
      ),
    )
    .toBe(0);
  expect(await line()).toBe(1);
  await expect(page.locator(".tab-group-lines")).toBeVisible();
});

for (const [theme, fill, ink] of [
  // The green group: a soft fill with a deep ink of its hue, per theme.
  ["light", "rgb(207, 227, 217)", "rgb(36, 88, 71)"],
  ["dark", "rgb(43, 60, 54)", "rgb(148, 200, 182)"],
])
  test(`${theme}: group colours follow the theme`, async ({ page }) => {
    await boot(page, 8);
    if (theme === "dark")
      await page.evaluate(
        () => (document.documentElement.dataset.theme = "dark"),
      );
    const pill = page.locator(".tab-group").first();
    await expect(pill).toHaveCSS("background-color", fill);
    await expect(pill).toHaveCSS("color", ink);
  });

// The < > arrows show only when the tabs overflow. A fold slides tabs with
// transforms; those must not count as overflow, or the arrows flash and the
// strip jerks sideways while the tabs move.
test("folding near the edge changes the arrows once, never back and forth", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await installFolio(page);
  await page.addInitScript(() => {
    const doc = (id, groupId) => ({
      id,
      name: `Note number ${id}.md`,
      fileId: id,
      groupId,
      mode: "read",
      document: {
        id,
        name: `Note number ${id}.md`,
        path: `C:/s/${id}.md`,
        version: "1",
        text: "# x\n",
      },
    });
    window.folio = folioTest.mock({
      ready: async () => ({
        incoming: [],
        roots: [],
        active: "d10",
        restored: Array.from({ length: 24 }, (_, i) =>
          doc("d" + i, i < 6 ? "g1" : null),
        ),
        settings: {
          sidebar: false,
          tabGroups: [{ id: "g1", name: "5980", color: "rose" }],
        },
      }),
    });
  });
  await page.goto("/");
  await page.locator(".tab-group").waitFor();
  await expect(page.locator(".topbar")).toHaveAttribute(
    "data-overflow",
    "true",
  );
  const flips = () =>
    page.evaluate(async () => {
      const bar = document.querySelector(".topbar"),
        log = [bar.dataset.overflow];
      const watch = new MutationObserver(() => log.push(bar.dataset.overflow));
      watch.observe(bar, {
        attributes: true,
        attributeFilter: ["data-overflow"],
      });
      document.querySelector(".tab-group").click();
      await new Promise((resolve) => setTimeout(resolve, 600));
      watch.disconnect();
      // Consecutive repeats are no visible change.
      return log.filter((value, i) => i === 0 || value !== log[i - 1]);
    });
  expect(await flips()).toEqual(["true", "false"]);
  expect(await flips()).toEqual(["false", "true"]);
});

test("a middle click closes a tab", async ({ page }) => {
  await boot(page, 8);
  await expect(page.locator("#tabs .tab")).toHaveCount(8);
  await tab(page, "实验.md").click({ button: "middle" });
  await expect(page.locator("#tabs .tab")).toHaveCount(7);
  await expect(page.getByRole("tab", { name: "实验.md" })).toHaveCount(0);
});

// v0.2.5 widened a pressed tab to the current tab's 100 px at once, so a
// narrow tab after the current one grew under the pointer, its close button
// came under it, and the release was not a click on the tab.
test("clicking a narrow tab after the current one switches to it", async ({
  page,
}) => {
  await boot(page);
  const target = tab(page, "论文.md");
  expect((await target.boundingBox()).width).toBeLessThan(60);
  const box = await target.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  expect((await target.boundingBox()).width).toBe(box.width);
  await page.mouse.up();
  await expect(target).toHaveClass(/active/);
  await expect(page.getByRole("tab", { name: "论文.md" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("a pointer that wanders while clicking still switches; a tab moved a little keeps its group", async ({
  page,
}) => {
  await boot(page);
  const names = () =>
    page
      .locator("#tabs .tab-label")
      .evaluateAll((all) => all.map((l) => l.getAttribute("aria-label")));
  const grouped = (name) =>
    tab(page, name).evaluate((el) => el.classList.contains("grouped"));
  const order = await names();
  // Press, move past the drag threshold and back, release: a click.
  const conv = tab(page, "卷积.md");
  let box = await conv.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 9, y, { steps: 3 });
  await page.waitForTimeout(50);
  await page.mouse.move(box.x + box.width / 2 + 2, y, { steps: 2 });
  await page.mouse.up();
  await expect(conv).toHaveClass(/active/);
  expect(await grouped("卷积.md")).toBe(true);
  expect(await names()).toEqual(order);
  // The current (wide) grouped tab dragged within its own place: the gap it
  // left is not "outside the group".
  box = await conv.boundingBox();
  await page.mouse.move(box.x + 12, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 6, y, { steps: 6 });
  await page.waitForTimeout(50);
  await page.mouse.up();
  expect(await grouped("卷积.md")).toBe(true);
  expect(await names()).toEqual(order);
});

test("a tab dropped between two tabs of a group joins the group there", async ({
  page,
}) => {
  await boot(page, 14);
  const label = (name) => page.getByRole("tab", { name, exact: true });
  const a = await tab(page, "傅里叶.md").boundingBox(),
    b = await tab(page, "卷积.md").boundingBox(),
    from = await tab(page, "论文.md").boundingBox();
  const y = from.y + from.height / 2;
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  // To the boundary between the group's first two tabs.
  await page.mouse.move((a.x + a.width + b.x) / 2, y, { steps: 12 });
  await page.waitForTimeout(60);
  await expect(tab(page, "卷积.md")).toHaveClass(/drop-before/);
  await expect(
    page.getByRole("button", { name: "分组 信号处理", exact: true }),
  ).toHaveClass(/drop-into/);
  await page.mouse.up();
  await expect(tab(page, "论文.md")).toHaveClass(/grouped/);
  const order = await page
    .locator("#tabs .tab-label")
    .evaluateAll((all) => all.map((l) => l.getAttribute("aria-label")));
  expect(order.slice(0, 4)).toEqual([
    "傅里叶.md",
    "论文.md",
    "卷积.md",
    "采样.md",
  ]);
  await expect(label("论文.md")).toHaveAttribute("aria-selected", "false");
});
