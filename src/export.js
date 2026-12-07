import { t } from "../desktop/i18n.mjs";
import { loadMath, mayContainMath } from "./markdown.js";
import { renderDocument } from "./document-render.js";
import { loadHighlighter, mayContainCode } from "./highlighting.js";
import { renderDiagrams } from "./diagrams.js";
import { icon } from "./icons.js";
import {
  readingWeight,
  bodyFontWeight,
  emphasisWeight,
  serifWeights,
  subsetFontCss,
} from "./typography.js";
import exportCSS from "./export.css?raw";
import tableCSS from "./tables.css?raw";
import imageLayoutCSS from "./image-layout.css?raw";
import katexCSS from "katex/dist/katex.min.css?raw";
import { serifFaceCss, serifCjkUrl } from "./reading-fonts.js";
import { userFaceCss, downloadedIn, fileReady } from "./user-fonts.js";
import monoCSS from "@fontsource-variable/jetbrains-mono/index.css?raw";
import monoItalicCSS from "@fontsource-variable/jetbrains-mono/wght-italic.css?raw";

export { subsetFontCss };

async function completeDiagrams(host) {
  const blocks = [...host.querySelectorAll("pre > code.language-mermaid")];
  if (!blocks.length) return;
  await new Promise((resolve, reject) => {
    const observer = new MutationObserver(check);
    const timeout = setTimeout(() => {
      observer.disconnect();
      reject(Error(t("图表仍在渲染，请稍后再次导出")));
    }, 15000);
    function check() {
      if (
        !blocks.every((code) =>
          code.parentElement.dataset.diagramTheme?.startsWith("light/"),
        )
      )
        return;
      clearTimeout(timeout);
      observer.disconnect();
      resolve();
    }
    observer.observe(host, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    renderDiagrams(host, "light", check, { fit: false });
  });
}

// The headings of a standalone HTML page as links beside its text: each label
// a copy of its heading (formulas included), without the heading's own links
// or ids. Indented by level below the shallowest one. Fewer than two headings
// need no list.
export function headingList(host) {
  const headings = [...host.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(
    (heading) => heading.id && heading.textContent.trim(),
  );
  if (headings.length < 2) return "";
  const top = Math.min(...headings.map((h) => Number(h.tagName[1])));
  const nav = document.createElement("nav");
  nav.className = "export-toc";
  nav.setAttribute("aria-label", t("本文目录"));
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "export-toc-toggle";
  toggle.setAttribute("popovertarget", "export-toc-panel");
  toggle.setAttribute("popovertargetaction", "toggle");
  toggle.setAttribute("aria-label", t("切换本文目录"));
  toggle.setAttribute("title", t("切换本文目录"));
  toggle.innerHTML = icon("outline");
  const panel = document.createElement("div");
  panel.id = "export-toc-panel";
  panel.className = "export-toc-panel";
  panel.setAttribute("popover", "auto");
  const header = document.createElement("div");
  header.className = "export-toc-header";
  const headingEl = document.createElement("span");
  headingEl.className = "export-toc-heading";
  headingEl.textContent = t("本文目录");
  const close = document.createElement("button");
  close.type = "button";
  close.className = "export-toc-close";
  close.setAttribute("popovertarget", "export-toc-panel");
  close.setAttribute("popovertargetaction", "hide");
  close.setAttribute("aria-label", t("关闭"));
  close.setAttribute("title", t("切换本文目录"));
  close.innerHTML = icon("outline");
  header.append(headingEl, close);
  const list = document.createElement("ol");
  list.className = "export-toc-list";
  for (const heading of headings) {
    const item = document.createElement("li"),
      link = document.createElement("a");
    item.className = "toc-l" + (Number(heading.tagName[1]) - top + 1);
    link.setAttribute("href", "#" + heading.id);
    const label = heading.cloneNode(true);
    for (const inner of label.querySelectorAll("a"))
      inner.replaceWith(...inner.childNodes);
    for (const element of label.querySelectorAll("[id]"))
      element.removeAttribute("id");
    link.append(...label.childNodes);
    item.append(link);
    list.append(item);
  }
  panel.append(header, list);
  nav.append(toggle, panel);
  return nav.outerHTML;
}

export async function exportNote(format, { doc, toc = false }) {
  if (!window.folio?.exportNote) throw Error(t("请在桌面版中导出笔记"));
  if (!doc || !["pdf", "html"].includes(format))
    throw Error(t("没有可导出的笔记"));
  const host = document.createElement("article");
  host.style.cssText =
    "position:fixed;left:-20000px;top:0;width:760px;visibility:hidden;pointer-events:none";
  host.setAttribute("aria-hidden", "true");
  await Promise.all([
    mayContainMath(doc.text) && loadMath(),
    mayContainCode(doc.text) && loadHighlighter(),
  ]);
  host.innerHTML = renderDocument(doc).html;
  document.body.append(host);
  try {
    await completeDiagrams(host);
    for (const button of host.querySelectorAll("button, .section-summary"))
      button.remove();
    for (const block of host.querySelectorAll(".code-block"))
      block.replaceWith(block.querySelector("pre"));
    for (const details of host.querySelectorAll("details")) details.open = true;
    const tableStyle = ["soft", "plain", "grid"].includes(
      document.documentElement.dataset.tableStyle,
    )
      ? document.documentElement.dataset.tableStyle
      : "soft";
    for (const table of host.querySelectorAll(".table-scroll")) {
      table.classList.add("folio-table-" + tableStyle);
      if (document.documentElement.dataset.tableWidth === "full")
        table.classList.add("folio-table-full");
      table.removeAttribute("tabindex");
    }
    for (const check of host.querySelectorAll('.fm-check[data-on="true"]'))
      check.classList.add("fm-check-on");
    for (const element of host.querySelectorAll("*")) {
      element.classList.remove("collapsed", "located");
      for (const attribute of [...element.attributes])
        if (
          attribute.name.startsWith("data-") ||
          attribute.name.startsWith("on")
        )
          element.removeAttribute(attribute.name);
    }
    // PDF bookmarks take a heading's accessible text, in which a formula is
    // empty (its MathML is clipped, its drawing aria-hidden): "1 傅里叶变换 "
    // instead of "1 傅里叶变换 F{f}(ω)". In headings, the drawing is read
    // instead (the tagged PDF carries no MathML either).
    // A link to another note or a local file cannot open from a PDF: it
    // resolved against the export's private address (https://folio-export.
    // invalid/…). Its text stays, as text. (A standalone HTML keeps relative
    // links, which work beside the notes.)
    if (format === "pdf")
      for (const link of host.querySelectorAll("a[href]"))
        if (!/^(?:https?:|mailto:|tel:|#)/i.test(link.getAttribute("href")))
          link.replaceWith(...link.childNodes);
    if (format === "pdf")
      for (const drawing of host.querySelectorAll(
        ":is(h1,h2,h3,h4,h5,h6) .katex-html",
      )) {
        drawing.removeAttribute("aria-hidden");
        drawing.parentElement
          ?.querySelector(":scope > .katex-mathml")
          ?.setAttribute("aria-hidden", "true");
      }
    // An image shown at its recorded density (image-density.js) keeps that
    // size as a width of its own: the export embeds its file alone.
    await Promise.all(
      [...host.querySelectorAll("img[srcset]")].map(async (image) => {
        await image.decode().catch(() => {});
        if (image.naturalWidth) image.style.width = image.naturalWidth + "px";
        image.removeAttribute("srcset");
      }),
    );
    const images = [],
      warnings = [];
    for (const image of host.querySelectorAll("img")) {
      const source = image.getAttribute("src") || "";
      if (source.startsWith("folio-asset:")) {
        const url = new URL(source),
          key = crypto.randomUUID();
        if (url.hostname !== doc.fileId) throw Error(t("图片不属于当前笔记"));
        images.push({ key, path: url.searchParams.get("path") || "" });
        image.setAttribute("src", "folio-export-image:" + key);
      } else if (!/^data:image\/(png|jpeg|gif|webp);base64,/i.test(source)) {
        const label =
          image.alt || t("有一张图片无法嵌入（远程图片不联网下载）");
        const placeholder = document.createElement("span");
        placeholder.textContent = label;
        placeholder.className = "export-image-note";
        image.replaceWith(placeholder);
        warnings.push(label);
      }
      image.removeAttribute("loading");
      image.removeAttribute("decoding");
    }
    const root = document.documentElement;
    const typeface = root.dataset.typeface;
    const labOldCjk = root.dataset.labChineseFont === "old";
    // The stacks the note is shown in (system families chosen in Settings
    // included); downloaded faces in them are embedded, subset to the note's
    // characters (desktop/export.mjs), and a face not on disk exports with
    // the system faces after it.
    const stack = (name) =>
      getComputedStyle(root)
        .getPropertyValue(name)
        .trim()
        .replace(/\s*,\s*/g, ",")
        .replace(/\s+/g, " ");
    const family =
      stack("--font-note") || '"Microsoft YaHei","PingFang SC",sans-serif';
    const customCode = Boolean(root.style.getPropertyValue("--font-code"));
    const codeFamily = customCode ? stack("--font-code") : "";
    // Variable faces take plain weights (the serif pairing's Chinese faces are
    // pinned per weight); static ones snap, with the axis set for any
    // variable Latin face in the stack.
    const variable =
      !labOldCjk &&
      (typeface === "serif" ||
        (typeface === "balanced" && fileReady("noto-sans-sc")));
    const rawWeight = Number(
      root.style.getPropertyValue("--note-wght") ||
        root.style.getPropertyValue("--note-weight"),
    );
    const weightSetting = root.dataset.weight;
    const autoRule = root.dataset.labAutoWeight === "old" ? "v064" : "new";
    const wght =
      typeface === "serif"
        ? readingWeight({
            weight: weightSetting || "auto",
            theme: "light",
            autoRule,
            typeface: "serif",
          })
        : readingWeight({ weight: rawWeight || 400 });
    const staticWeight = bodyFontWeight(wght);
    const serif =
      typeface === "serif"
        ? serifWeights(wght, {
            weight: weightSetting || "auto",
            theme: "light",
            autoRule,
          })
        : null;
    const boldWeight = serif ? serif.strong.weight : emphasisWeight(wght);
    const headingWeight = serif ? serif.heading.weight : boldWeight;
    const navHtml = format === "html" && toc ? headingList(host) || null : null;
    const usedText = host.textContent + (navHtml ? t("本文目录") : "");
    // The serif pairing always embeds its bundled Latin faces, and its Chinese
    // faces (one per weight in use) once the Chinese file is on disk.
    const own = new Set(
      labOldCjk ? [] : [...downloadedIn(family), ...downloadedIn(codeFamily)],
    );
    const fontFaces =
      (typeface === "serif"
        ? subsetFontCss(
            serifFaceCss(
              [serif.body, serif.strong, serif.heading],
              undefined,
              own.has("noto-serif-sc") ? serifCjkUrl() : null,
            ),
            usedText,
          )
        : "") +
      "\n" +
      userFaceCss(undefined, (id) => own.has(id));
    // Chinese inside formulas follows the body face, as it does in the reader.
    const mathScaleCss =
      typeface === "serif"
        ? ""
        : "\n:root{--math-inline-scale:1.05;--math-display-scale:1.12}";
    const fontWeightCss =
      mathScaleCss +
      `\n.katex .cjk_fallback{font-family:${family}}` +
      (codeFamily ? `\ncode,pre{font-family:${codeFamily}}` : "") +
      `\n:root{--strong-weight:${boldWeight}}` +
      (variable
        ? `\nbody{font-family:${family};font-weight:${wght}} strong,b,th,summary{font-weight:${boldWeight}} h1,h2,h3,h4,h5,h6{font-weight:${headingWeight}} .fm-title{font-weight:${headingWeight}}`
        : `\nbody{font-family:${family};font-weight:${staticWeight};font-variation-settings:"wght" ${wght}} strong,b,th,summary{font-weight:${boldWeight};font-variation-settings:"wght" ${boldWeight}} h1,h2,h3,h4,h5,h6{font-weight:${headingWeight};font-variation-settings:"wght" ${headingWeight}} .fm-title{font-weight:${headingWeight};font-variation-settings:"wght" ${headingWeight}} pre,.katex{font-variation-settings:normal}`);
    const readingStyle = ["relaxed", "standard", "compact"].includes(
      document.documentElement.dataset.readingStyle,
    )
      ? document.documentElement.dataset.readingStyle
      : "standard";
    const readingStyleCss =
      readingStyle === "relaxed"
        ? "\n:root{--exp-lh:1.85;--exp-pre-lh:1.65;--table-lh:1.65;--gap-scale:1.15}"
        : readingStyle === "compact"
          ? "\n:root{--exp-lh:1.7;--exp-head-lh:1.3;--h1-scale:1.6;--h2-scale:1.32;--h3-scale:1.15;--h4-scale:1.05;--h5-scale:1;--h6-scale:0.94;--exp-h1-m:0 0 0.95em;--exp-h2-m:1.55em 0 0.45em;--exp-h3-m:1.55em 0 0.45em;--exp-h4-m:0.95em 0 0.45em;--exp-h5-m:0.95em 0 0.45em;--exp-h6-m:0.95em 0 0.45em;--exp-p-mb:0.95em;--exp-list-m:0.95em 0;--exp-li-y:0.28em;--exp-li-p-y:0.95em;--exp-sublist-y:0.45em 0;--exp-hr-y:0.95em;--exp-img-y:0.95em;--gap-row-y:0.95em;--gap-col-y:0.95em;--pad-pre:12px 16px 14px;--exp-pre-y:0.95em;--exp-pre-lh:1.5;--exp-bq-m:0.95em 0;--pad-bq:0.45em 1.05em;--exp-bq-border:3px solid color-mix(in srgb,#246d5d 42%,transparent);--exp-bq-bg:color-mix(in srgb,#246d5d 3.5%,#fff);--exp-bq-radius:0 4px 4px 0;--gap-table-y:0.95em;--table-lh:1.5;--pad-table-cell:0.45em 0.8em;--exp-table-m:0.95em 0;--exp-cell-pad:0.45em 0.8em;--exp-details-m:0.95em 0;--pad-details:10px 14px;--exp-math-y:0.95em;--exp-math-pair:0.95em;--pad-math-y:0.125em;--fn-sep-display:none;--exp-fn-size:0.88em;--exp-fn-lh:1.65;--exp-fn-mt:1.55em;--exp-fn-pt:0.95em;--exp-fn-color:#68716e;--exp-fn-list-m:0;--exp-fn-li-y:0.28em;--exp-fn-p-y:0;--exp-fn-p2-mt:0.45em}"
          : typeface === "serif"
            ? "\n:root{--exp-lh:1.7}"
            : "";
    warnings.push(
      ...[...host.querySelectorAll(".math-error,.diagram-error")].map(
        (element) => element.textContent,
      ),
    );
    return await window.folio.exportNote({
      format,
      name: doc.name,
      fileId: doc.fileId || null,
      html: host.innerHTML,
      fontText: usedText,
      nav: navHtml,
      css:
        katexCSS +
        "\n" +
        fontFaces +
        monoCSS +
        monoItalicCSS +
        "\n" +
        exportCSS +
        tableCSS +
        imageLayoutCSS +
        fontWeightCss +
        readingStyleCss,
      images,
      warnings,
    });
  } finally {
    host.remove();
  }
}
