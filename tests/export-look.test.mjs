import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const edgePath =
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const stubModules = {
  "/src/markdown.js":
    "export const loadMath = async () => {}; export const mayContainMath = () => false;",
  "/src/document-render.js":
    "export const renderDocument = () => ({ html: '' });",
  "/src/highlighting.js":
    "export const loadHighlighter = async () => {}; export const mayContainCode = () => false;",
  "/src/diagrams.js": "export const renderDiagrams = () => {};",
  "/src/typography.js":
    "export const readingWeight = () => 400; export const bodyFontWeight = () => 400; export const emphasisWeight = () => 600; export const serifWeights = () => ({ body: { weight: 400 }, strong: { weight: 750 }, heading: { weight: 725 } }); export const subsetFontCss = (s) => s;",
  "/src/reading-fonts.js":
    "export const serifFaceCss = () => ''; export const serifCjkUrl = () => '';",
  "/src/user-fonts.js":
    "export const userFaceCss = () => ''; export const downloadedIn = () => []; export const fileReady = () => false;",
  "/src/export.css?raw": `export default ${JSON.stringify(fs.readFileSync(path.join(project, "src/export.css"), "utf8"))};`,
  "/src/tables.css?raw": `export default ${JSON.stringify(fs.readFileSync(path.join(project, "src/tables.css"), "utf8"))};`,
  "/src/image-layout.css?raw": `export default ${JSON.stringify(fs.readFileSync(path.join(project, "src/image-layout.css"), "utf8"))};`,
  "katex/dist/katex.min.css?raw": "export default '';",
  "@fontsource-variable/jetbrains-mono/index.css?raw": "export default '';",
  "@fontsource-variable/jetbrains-mono/wght-italic.css?raw":
    "export default '';",
};

const svgData = (w, h, label) =>
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#eee"/><text x="8" y="20">${label}</text></svg>`,
  ).toString("base64");

async function renderFixturePage(page) {
  const exportCss = fs.readFileSync(
    path.join(project, "src/export.css"),
    "utf8",
  );
  const tableCss = fs.readFileSync(
    path.join(project, "src/tables.css"),
    "utf8",
  );
  const imageCss = fs.readFileSync(
    path.join(project, "src/image-layout.css"),
    "utf8",
  );

  await page.route("http://export-look.test/**", async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname + url.search;
    if (key === "/index.html") {
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>${exportCss}\n${tableCss}\n${imageCss}\n:root{--strong-weight:750}\nbody{font-weight:400} strong,b,th,summary{font-weight:750} h1,h2,h3,h4,h5,h6{font-weight:725}</style>
<script type="importmap">
{"imports":{
  "katex/dist/katex.min.css?raw":"http://export-look.test/virtual/katex.js",
  "@fontsource-variable/jetbrains-mono/index.css?raw":"http://export-look.test/virtual/mono.js",
  "@fontsource-variable/jetbrains-mono/wght-italic.css?raw":"http://export-look.test/virtual/mono-it.js"
}}
</script>
</head>
<body><article></article></body>
</html>`,
      });
    }
    if (key === "/virtual/katex.js")
      return route.fulfill({
        contentType: "text/javascript; charset=utf-8",
        body: stubModules["katex/dist/katex.min.css?raw"],
      });
    if (key === "/virtual/mono.js")
      return route.fulfill({
        contentType: "text/javascript; charset=utf-8",
        body: stubModules["@fontsource-variable/jetbrains-mono/index.css?raw"],
      });
    if (key === "/virtual/mono-it.js")
      return route.fulfill({
        contentType: "text/javascript; charset=utf-8",
        body: stubModules[
          "@fontsource-variable/jetbrains-mono/wght-italic.css?raw"
        ],
      });
    if (Object.hasOwn(stubModules, key)) {
      return route.fulfill({
        contentType: "text/javascript; charset=utf-8",
        body: stubModules[key],
      });
    }
    const rel = url.pathname.replace(/^\/+/, "");
    const abs = path.resolve(project, rel);
    if (
      !abs.startsWith(project + path.sep) ||
      !fs.existsSync(abs) ||
      !fs.statSync(abs).isFile()
    ) {
      return route.fulfill({ status: 404 });
    }
    return route.fulfill({
      contentType: "text/javascript; charset=utf-8",
      body: fs.readFileSync(abs, "utf8"),
    });
  });

  await page.goto("http://export-look.test/index.html", { waitUntil: "load" });
  const imgs = {
    at: svgData(160, 100, "at"),
    vert: svgData(160, 100, "vert"),
    path: svgData(240, 135, "path"),
  };
  await page.evaluate(async (data) => {
    const { propertiesCard } = await import("/src/properties.js");
    const { headingList } = await import("/src/export.js");
    const article = document.querySelector("article");
    const fmHtml = propertiesCard(
      [
        'title: "导出测试：属性、图片表格与目录"',
        "created: 2026-11-24",
        "updated: 2026-11-24",
        "tags: [测试, 导出]",
        "draft: true",
      ].join("\n"),
      { open: true },
    );
    article.innerHTML =
      fmHtml +
      `<h1 id="top">导出测试：属性、图片表格与目录</h1>` +
      `<section class="note-section"><h3 id="s1">引言：一段较长的引导文字</h3><div class="section-body"><p>正文内容。</p></div></section>` +
      `<section class="note-section"><h3 id="s2">第二节：<mark style="background-color:#bde0bf;color:#000000">标题中带高亮</mark></h3><div class="section-body">` +
      `<div class="table-scroll folio-table-soft"><table><thead><tr><th>图式</th><th>介词</th><th>几何特征</th><th>例句</th></tr></thead><tbody>` +
      `<tr><td><img src="${data.at}" width="120" alt=""></td><td><em>at</em></td><td>示例说明文字，描述这一类空间关系的几何特征</td><td><em>example phrase here</em>（示例译文，长度与原句相近）</td></tr>` +
      `<tr><td><img src="${data.vert}" width="160" alt=""></td><td><em>up / down</em>；<em>over / under</em></td><td>示例说明文字，描述这一类空间关系的几何特征</td><td><em>example phrase here</em>（示例译文，长度与原句相近）</td></tr>` +
      `<tr><td><img src="${data.path}" width="180" alt=""></td><td><em>from / to</em>；<em>through / across</em></td><td>示例说明文字，描述这一类空间关系的几何特征</td><td><em>example phrase here</em>（示例译文，长度与原句相近）</td></tr>` +
      `</tbody></table></div></div></section>` +
      `<section class="note-section"><h3 id="s3">第三节：后续内容</h3></section>`;
    for (const check of article.querySelectorAll('.fm-check[data-on="true"]'))
      check.classList.add("fm-check-on");
    const navHtml = headingList(article);
    if (navHtml) {
      document.body.classList.add("with-toc");
      article.insertAdjacentHTML("beforebegin", navHtml);
    }
    await Promise.all(
      [...document.images].map((i) => i.decode().catch(() => {})),
    );
  }, imgs);
}

test("export look: properties rows, table image widths, and outline popover match the app", async (t) => {
  const browser = await chromium.launch({
    ...(fs.existsSync(edgePath) ? { executablePath: edgePath } : {}),
    headless: true,
  });
  try {
    await t.test(
      "properties block rows align like the app properties line",
      async () => {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: 1,
        });
        const page = await context.newPage();
        await renderFixturePage(page);
        const fm = await page.evaluate(() => {
          const el = document.querySelector("details.front-matter");
          const s = getComputedStyle(el);
          const sum = el.querySelector(":scope > summary");
          const ss = getComputedStyle(sum);
          const sr = sum.getBoundingClientRect();
          const rows = [...el.querySelectorAll(".fm-row")].map((row) => {
            const r = row.getBoundingClientRect();
            const rs = getComputedStyle(row);
            const key = row.querySelector(".fm-key");
            const kr = key.getBoundingClientRect();
            const icon = key.querySelector(".ui-icon");
            const ir = icon.getBoundingClientRect();
            const val = row.querySelector(".fm-value");
            const vr = val.getBoundingClientRect();
            return {
              keyText: key.textContent.trim(),
              h: r.height,
              gridCols: rs.gridTemplateColumns,
              keyCy: kr.top + kr.height / 2,
              iconW: ir.width,
              iconCy: ir.top + ir.height / 2,
              valCy: vr.top + vr.height / 2,
            };
          });
          const pill = el.querySelector(".fm-pill");
          const ps = getComputedStyle(pill);
          const check = el.querySelector(".fm-check-on");
          const cs = getComputedStyle(check);
          return {
            borderTopWidth: parseFloat(s.borderTopWidth),
            bg: s.backgroundColor,
            summaryH: sr.height,
            summaryWeight: ss.fontWeight,
            rows,
            pillBg: ps.backgroundColor,
            pillRadius: parseFloat(ps.borderRadius),
            checkBg: cs.backgroundColor,
          };
        });
        await context.close();
        assert.equal(fm.borderTopWidth, 0);
        assert.ok(fm.bg === "rgba(0, 0, 0, 0)" || fm.bg === "transparent");
        assert.ok(
          fm.summaryH >= 18 && fm.summaryH <= 26,
          `summaryH=${fm.summaryH}`,
        );
        assert.equal(fm.summaryWeight, "400");
        assert.ok(fm.rows.length >= 4);
        for (const r of fm.rows) {
          assert.notEqual(
            r.gridCols,
            "none",
            `row ${r.keyText} gridCols=${r.gridCols}`,
          );
          assert.ok(r.h >= 28 && r.h <= 34, `row ${r.keyText} h=${r.h}`);
          assert.ok(
            r.iconW >= 14 && r.iconW <= 16,
            `row ${r.keyText} iconW=${r.iconW}`,
          );
          assert.ok(
            Math.abs(r.iconCy - r.keyCy) <= 1.5,
            `row ${r.keyText} iconCy=${r.iconCy} vs keyCy=${r.keyCy}`,
          );
          assert.ok(
            Math.abs(r.valCy - r.keyCy) <= 2.5,
            `row ${r.keyText} valCy=${r.valCy} vs keyCy=${r.keyCy}`,
          );
        }
        assert.notEqual(fm.pillBg, "rgba(0, 0, 0, 0)");
        assert.ok(fm.pillRadius >= 3);
        assert.notEqual(fm.checkBg, "rgba(0, 0, 0, 0)");
      },
    );

    await t.test(
      "table cell img[width] keeps its width on screen and in print",
      async () => {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: 1,
        });
        const page = await context.newPage();
        await renderFixturePage(page);
        const readImgs = () =>
          page.evaluate(() =>
            [...document.querySelectorAll("td img[width]")].map((img) => {
              const r = img.getBoundingClientRect();
              const tdR = img.closest("td").getBoundingClientRect();
              const s = getComputedStyle(img);
              return {
                expected: parseFloat(img.getAttribute("width")),
                w: r.width,
                tdW: tdR.width,
                marginTop: parseFloat(s.marginTop),
                marginBottom: parseFloat(s.marginBottom),
              };
            }),
          );
        const screenImgs = await readImgs();
        await page.setViewportSize({ width: 673, height: 960 });
        await page.emulateMedia({ media: "print" });
        const printImgs = await readImgs();
        await context.close();
        for (const list of [screenImgs, printImgs]) {
          assert.equal(list.length, 3);
          for (const im of list) {
            assert.ok(
              Math.abs(im.w - im.expected) <= 1.5,
              `img w=${im.w}, expected ${im.expected}`,
            );
            assert.ok(
              im.tdW >= im.expected,
              `tdW=${im.tdW} < expected=${im.expected}`,
            );
            assert.equal(im.marginTop, 0);
            assert.equal(im.marginBottom, 0);
          }
        }
      },
    );

    await t.test(
      "outline toggle and popover panel match the app and dismiss cleanly",
      async () => {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: 1,
        });
        const page = await context.newPage();
        await renderFixturePage(page);
        const initial = await page.evaluate(() => {
          const toggle = document.querySelector(".export-toc-toggle");
          const panel = document.querySelector("#export-toc-panel");
          const legacy = document.querySelector(".export-toc-title");
          const tr = toggle?.getBoundingClientRect();
          const svg = toggle?.querySelector("svg");
          return {
            hasToggle: Boolean(toggle),
            hasPanel: Boolean(panel),
            hasLegacy: Boolean(legacy),
            w: tr?.width || 0,
            h: tr?.height || 0,
            rightGap: tr ? window.innerWidth - tr.right : -1,
            stroke: svg?.getAttribute("stroke-width") || "",
          };
        });
        assert.equal(initial.hasToggle, true);
        assert.equal(initial.hasPanel, true);
        assert.equal(initial.hasLegacy, false);
        assert.ok(
          Math.abs(initial.w - 28) <= 0.5 && Math.abs(initial.h - 28) <= 0.5,
        );
        assert.ok(initial.rightGap >= 0 && initial.rightGap <= 20);
        assert.equal(initial.stroke, "1.6");

        const toggle = page.locator(".export-toc-toggle");
        const panel = page.locator("#export-toc-panel");
        await toggle.hover();
        await page.waitForTimeout(140);
        const hoverBg = await toggle.evaluate(
          (el) => getComputedStyle(el).backgroundColor,
        );
        assert.notEqual(hoverBg, "rgba(0, 0, 0, 0)");

        await toggle.click();
        await page.waitForTimeout(240);
        const openInfo = await panel.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          const mark = el.querySelector("a mark");
          return {
            isOpen: el.matches(":popover-open"),
            w: r.width,
            borderTopWidth: parseFloat(s.borderTopWidth),
            markBg: mark ? getComputedStyle(mark).backgroundColor : null,
          };
        });
        assert.equal(openInfo.isOpen, true);
        assert.ok(Math.abs(openInfo.w - 224) <= 1, `panel width=${openInfo.w}`);
        assert.equal(openInfo.borderTopWidth, 0);
        assert.equal(openInfo.markBg, "rgba(0, 0, 0, 0)");

        await page.keyboard.press("Escape");
        await page.waitForTimeout(240);
        assert.equal(
          await panel.evaluate((el) => el.matches(":popover-open")),
          false,
        );

        await toggle.click();
        await page.waitForTimeout(240);
        await page.locator(".export-toc-close").click();
        await page.waitForTimeout(240);
        assert.equal(
          await panel.evaluate((el) => el.matches(":popover-open")),
          false,
        );

        await toggle.click();
        await page.waitForTimeout(240);
        await page.mouse.click(200, 300);
        await page.waitForTimeout(240);
        assert.equal(
          await panel.evaluate((el) => el.matches(":popover-open")),
          false,
        );

        await page.emulateMedia({ media: "print" });
        const printDisplay = await page
          .locator("nav.export-toc")
          .evaluate((el) => getComputedStyle(el).display);
        assert.equal(printDisplay, "none");
        await context.close();
      },
    );
  } finally {
    await browser.close();
  }
});
