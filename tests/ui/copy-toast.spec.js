import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";

const note =
  "# Title\n\n" +
  "Plain **bold text** and $x^2$ end.\n\n" +
  "```js\nconst a = 1;\n```\n";

async function openNote(page, settings = {}) {
  await installFolio(page);
  await page.addInitScript(
    ({ text, settings }) => {
      window.folio = folioTest.mock({
        ready: async () => ({
          incoming: [
            {
              id: "n",
              name: "Copy.md",
              path: "C:/synthetic/Copy.md",
              version: "v1",
              text,
            },
          ],
          restored: [],
          roots: [],
          settings,
        }),
      });
    },
    { text: note, settings },
  );
  await page.goto("/");
  await expect(page.locator("#content .katex").first()).toBeVisible();
}

async function selectParagraph(page) {
  await page.evaluate(() => {
    const p = document.querySelector("#content p");
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
}

test("explicit copy commands show toast while plain Ctrl+C and inline code copy do not", async ({
  page,
}) => {
  await openNote(page);

  await selectParagraph(page);
  await page.keyboard.press("Control+c");
  await expect(page.locator("#toast")).toBeHidden();

  await selectParagraph(page);
  await page.locator("#content p").click({ button: "right" });
  await page.locator("#context button", { hasText: "复制" }).first().click();
  await expect(page.locator("#toast")).toBeVisible();
  await expect(page.locator("#toast")).toHaveText("已复制");

  await page.evaluate(() => {
    document.querySelector("#toast").hidden = true;
    document.addEventListener(
      "copy",
      (event) => {
        window.copiedRendered = {
          html: event.clipboardData.getData("text/html"),
          text: event.clipboardData.getData("text/plain"),
        };
      },
      { once: true },
    );
  });
  await selectParagraph(page);
  await page.keyboard.press("Control+Shift+C");
  const rendered = await page.evaluate(() => window.copiedRendered);
  expect(rendered.html).toContain("<strong");
  expect(rendered.text).toContain("Plain bold text and");
  await expect(page.locator("#toast")).toBeVisible();
  await expect(page.locator("#toast")).toHaveText("已复制");

  await page.evaluate(() => {
    document.querySelector("#toast").hidden = true;
    navigator.clipboard.writeText = async () => {};
  });
  const copyBtn = page.locator("#content .code-copy").first();
  await copyBtn.click();
  await expect(copyBtn).toHaveText("已复制");
  await expect(page.locator("#toast")).toBeHidden();

  await page.evaluate(() => {
    document.querySelector("#toast").hidden = true;
    document.execCommand = () => false;
  });
  await selectParagraph(page);
  await page.locator("#content p").click({ button: "right" });
  await page.locator("#context button", { hasText: "复制" }).first().click();
  await expect(page.locator("#toast")).toBeVisible();
  await expect(page.locator("#toast")).toHaveText("复制失败");

  await page.evaluate(() => {
    document.querySelector("#toast").hidden = true;
  });
  await selectParagraph(page);
  await page.keyboard.press("Control+Shift+C");
  await expect(page.locator("#toast")).toBeVisible();
  await expect(page.locator("#toast")).toHaveText("复制失败");
});

test.describe("English locale", () => {
  test.use({ locale: "en-US" });

  test("failed and successful explicit copy show translated toasts", async ({
    page,
  }) => {
    await openNote(page);

    await selectParagraph(page);
    await page.locator("#content p").click({ button: "right" });
    await page.locator("#context button", { hasText: "Copy" }).first().click();
    await expect(page.locator("#toast")).toBeVisible();
    await expect(page.locator("#toast")).toHaveText("Copied");

    await page.evaluate(() => {
      document.querySelector("#toast").hidden = true;
    });
    await selectParagraph(page);
    await page.keyboard.press("Control+Shift+C");
    await expect(page.locator("#toast")).toBeVisible();
    await expect(page.locator("#toast")).toHaveText("Copied");

    await page.evaluate(() => {
      document.querySelector("#toast").hidden = true;
      document.execCommand = () => false;
    });
    await selectParagraph(page);
    await page.locator("#content p").click({ button: "right" });
    await page.locator("#context button", { hasText: "Copy" }).first().click();
    await expect(page.locator("#toast")).toBeVisible();
    await expect(page.locator("#toast")).toHaveText("Copy failed");

    await page.evaluate(() => {
      document.querySelector("#toast").hidden = true;
    });
    await selectParagraph(page);
    await page.keyboard.press("Control+Shift+C");
    await expect(page.locator("#toast")).toBeVisible();
    await expect(page.locator("#toast")).toHaveText("Copy failed");
  });
});
