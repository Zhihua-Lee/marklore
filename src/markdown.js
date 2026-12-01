import MarkdownIt from "markdown-it";
import footnote from "markdown-it-footnote";
import tasks from "markdown-it-task-lists";
import {
  highlightCode,
  highlighterReady,
  mayContainCode,
} from "./highlighting.js";
import { createFormulaHydrator } from "./formula-hydration.js";
import { decorateSortableTables } from "./table-sort.js";
import DOMPurify from "dompurify";
import { createBoundedCache } from "./bounded-cache.js";
import { decorateCodeBlocks } from "./code-blocks.js";
import { decorateTextColors } from "./text-colors.js";
import { t } from "../desktop/i18n.mjs";
import { propertiesCard } from "./properties.js";
import { leadingHeading } from "../desktop/note-names.mjs";
import { createSlugger } from "../desktop/slug.mjs";
import { imageLayout } from "./image-layout.js";
import { applyDensity } from "./image-density.js";

export function lineOffsets(source) {
  const offsets = [0];
  for (let i = 0; i < source.length; i++)
    if (source[i] === "\n") offsets.push(i + 1);
  offsets.push(source.length);
  return offsets;
}
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// KaTeX (~256 KB) loads on first use, so startup and math-free notes skip it.
// Until it arrives, formulas stay as their TeX source (never cached as such).
let katex = null,
  katexLoad = null;
export function loadMath() {
  return (katexLoad ??= import("katex").then(async (module) => {
    await mathFonts();
    katex = module.default;
  }));
}
// KaTeX's common fonts, loaded before the first formula is drawn: a font
// arriving later changes the size of every formula drawn with it, and with
// them the place of the text after them (the reading position included).
const MATH_FONTS = [
  "1em KaTeX_Main",
  "italic 1em KaTeX_Main",
  "bold 1em KaTeX_Main",
  "italic 1em KaTeX_Math",
  "1em KaTeX_AMS",
  "1em KaTeX_Size1",
  "1em KaTeX_Size2",
  "1em KaTeX_Size3",
  "1em KaTeX_Size4",
];
function mathFonts() {
  const fonts = typeof document !== "undefined" && document.fonts;
  if (!fonts?.load) return null;
  return Promise.race([
    Promise.all(MATH_FONTS.map((font) => fonts.load(font).catch(() => null))),
    // Never held up for long by a font that does not come.
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}
export const mathReady = () => katex !== null;
// Cheap pre-check for callers that must render synchronously after loading.
export const mayContainMath = (text) => /\$|\\[([]/.test(text);
// One entry per formula (display mode and TeX; the KaTeX options are fixed):
// KaTeX's HTML, and once the formula has been put in a page, that HTML
// sanitized. A formula met again (the same one further on, the note drawn
// again, a tab coming back, the editor) is neither typeset nor sanitized
// again. Held in memory only; a long note's ~800 distinct formulas take about
// 4 MB.
const formulaCache = createBoundedCache({
  maxEntries: 8192,
  maxBytes: 32 * 1024 * 1024,
});
const formulaKey = (source, display) => (display ? "D" : "I") + source;
function remember(key, entry) {
  // A formula longer than this is rare and cheap to keep out.
  if (key.length < 20000)
    formulaCache.set(
      key,
      entry,
      (key.length + entry.html.length + (entry.safe?.length ?? 0)) * 2,
    );
}
function formulaEntry(source, display) {
  if (!katex) return null;
  const key = formulaKey(source, display);
  let entry = formulaCache.get(key);
  if (!entry) {
    entry = { key, html: typeset(source, display), safe: null };
    remember(key, entry);
  }
  return entry;
}
// KaTeX's output is sanitized like authored HTML (math runs without trust).
// Its own sanitizer instance keeps the configuration set once instead of
// parsing it for every formula.
let purifier = null;
function mathPurifier() {
  if (!purifier) {
    purifier = DOMPurify(window);
    purifier.setConfig({
      RETURN_DOM_FRAGMENT: true,
      ADD_TAGS: ["annotation", "semantics"],
      ADD_ATTR: ["encoding"],
      ADD_URI_SAFE_ATTR: ["d"],
    });
  }
  return purifier;
}
function sanitized(html) {
  const box = document.createElement("div");
  box.append(mathPurifier().sanitize(html));
  return box.innerHTML;
}
// Sanitizes, in one pass, the formulas of a batch about to be drawn that
// have not been yet (one pass costs about half of one per formula).
export function prepareFormulas(list) {
  const todo = new Set();
  for (const { source, display } of list) {
    const entry = formulaEntry(source, display);
    if (entry && entry.safe === null) todo.add(entry);
  }
  if (todo.size < 2) return;
  const entries = [...todo];
  const boxes = [
    ...mathPurifier().sanitize(
      entries.map((entry) => "<span>" + entry.html + "</span>").join(""),
    ).childNodes,
  ];
  // Anything unexpected: each is sanitized on its own when drawn.
  if (
    boxes.length !== entries.length ||
    boxes.some((box) => box.nodeName !== "SPAN")
  )
    return;
  entries.forEach((entry, i) => {
    entry.safe = boxes[i].innerHTML;
    remember(entry.key, entry);
  });
}
function formulaFragment(source, display) {
  const entry = formulaEntry(source, display);
  let safe;
  if (!entry) safe = sanitized(pendingMath(source));
  else {
    if (entry.safe === null) {
      entry.safe = sanitized(entry.html);
      remember(entry.key, entry);
    }
    safe = entry.safe;
  }
  const template = document.createElement("template");
  template.innerHTML = safe;
  return template.content;
}
function formulaMarkup(source, display, env) {
  if (!env?.mathFragments) return math(source, display);
  const html = env.deferMath ? null : math(source, display);
  const key = env.editNonce + ":" + env.mathFragments.length;
  env.mathFragments.push({
    key,
    html,
    source,
    display,
    sourceKey: String(display) + source,
  });
  return `<span data-folio-formula="${key}"></span>`;
}
// A formula as a sanitized DOM fragment, for the editor (src/rich/math.js);
// TeX source in a pending span until KaTeX has loaded.
export function formulaFragmentFor(source, display) {
  return formulaFragment(source, display);
}
function escapedDisplayMath(source) {
  let result = "";
  for (let i = 0; i < source.length;) {
    if (source[i] !== "\\") {
      result += source[i++];
      continue;
    }
    // Markdown escapes in a copied display block are not TeX escapes. Limit
    // repairs to that envelope, and keep literal text arguments byte-for-byte.
    const text = source
      .slice(i)
      .match(/^\\(?:text[a-zA-Z]*|operatorname\*?)\s*\{/);
    if (text) {
      let end = i + text[0].length,
        depth = 1;
      while (end < source.length && depth) {
        if (source[end] === "\\") end++;
        else if (source[end] === "{") depth++;
        else if (source[end] === "}") depth--;
        end++;
      }
      result += source.slice(i, end);
      i = end;
      continue;
    }
    let end = i + 1;
    while (source[end] === "\\") end++;
    if (end - i > 1) {
      if (end - i === 2 && /[,;!]/.test(source[end] || "")) {
        result += "\\" + source[end];
        i = end + 1;
      } else {
        // In particular, preserve aligned/matrix row separators.
        result += source.slice(i, end);
        i = end;
      }
      continue;
    }
    if (
      (source[i + 1] === "_" &&
        /[a-zA-Z0-9}\]]/.test(source[i - 1] || "") &&
        /[a-zA-Z0-9{\\]/.test(source[i + 2] || "")) ||
      (source[i + 1] === "*" && /\^\s*(?:\{\s*)?$/.test(source.slice(0, i)))
    ) {
      result += source[i + 1];
      i += 2;
    } else result += source[i++];
  }
  return result;
}
const pendingMath = (source) =>
  `<span class="math-pending">${escape(source)}</span>`;
function math(source, display) {
  if (!katex) {
    loadMath();
    return pendingMath(source);
  }
  return formulaEntry(source, display).html;
}
// Inserts <wbr class="math-brk"> between top-level KaTeX atom groups so inline
// formulas kept white-space:nowrap against following punctuation can still wrap.
function withInlineMathBreaks(html) {
  const start = html.indexOf('<span class="katex-html"');
  if (start < 0) return html;
  const openEnd = html.indexOf(">", start);
  if (openEnd < 0) return html;
  const tag = /<\/?span\b[^>]*>/g;
  tag.lastIndex = openEnd + 1;
  let out = html.slice(0, openEnd + 1),
    last = openEnd + 1,
    depth = 0,
    bases = 0,
    match;
  while ((match = tag.exec(html))) {
    if (match[0][1] === "/") {
      if (depth === 0) break;
      depth--;
      continue;
    }
    if (depth === 0 && /\bkatex-base\b/.test(match[0]) && bases++ > 0) {
      out += html.slice(last, match.index) + '<wbr class="math-brk">';
      last = match.index;
    }
    depth++;
  }
  return out + html.slice(last);
}
function typeset(source, display) {
  const normalized = source.replace(
    /\\(begin|end)\{(?:align\*?|equation\*?|gather\*?)\}/g,
    "\\$1{aligned}",
  );
  let html;
  try {
    html = katex.renderToString(normalized, {
      displayMode: display,
      throwOnError: true,
      trust: false,
      strict: "ignore",
      maxExpand: 1000,
      maxSize: 30,
      output: "htmlAndMathml",
    });
    if (!display) html = withInlineMathBreaks(html);
  } catch (e) {
    html = `<span class="math-error" title="${escape(e.message)}">${escape(source)}</span>`;
  }
  return html;
}
// Bold and italic beside Chinese, Japanese or Korean text (Settings →
// Reading): `**定义：**其中` is bold although CommonMark reads it as text (a
// closing `**` after punctuation must be followed by a space or more
// punctuation). With the setting on, a CJK character on the other side
// counts as that space. Only `*` runs change; `_` stays as CommonMark has it.
let cjkEmphasis = false;
export function setCjkEmphasis(on) {
  if (cjkEmphasis === !!on) return false;
  cjkEmphasis = !!on;
  return true;
}
const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]/u;
function cjkFriendly(md) {
  const Base = md.inline.State;
  const { isWhiteSpace, isPunctChar, isMdAsciiPunct } = md.utils;
  md.inline.State = class extends Base {
    scanDelims(start, canSplitWord) {
      const found = super.scanDelims(start, canSplitWord);
      if (!cjkEmphasis || this.src.charCodeAt(start) !== 0x2a) return found;
      const lastChar = start > 0 ? this.src.charCodeAt(start - 1) : 0x20;
      const nextChar =
        start + found.length < this.posMax
          ? this.src.charCodeAt(start + found.length)
          : 0x20;
      const last = String.fromCharCode(lastChar);
      const next = String.fromCharCode(nextChar);
      const lastCjk = CJK.test(last);
      const nextCjk = CJK.test(next);
      if (!lastCjk && !nextCjk) return found;
      const lastPunct = isMdAsciiPunct(lastChar) || isPunctChar(last);
      const nextPunct = isMdAsciiPunct(nextChar) || isPunctChar(next);
      const lastSpace = isWhiteSpace(lastChar);
      const nextSpace = isWhiteSpace(nextChar);
      const left =
        !nextSpace && (!nextPunct || lastSpace || lastPunct || lastCjk);
      const right =
        !lastSpace && (!lastPunct || nextSpace || nextPunct || nextCjk);
      return { ...found, can_open: left, can_close: right };
    }
  };
}
// Whether a line is in a fenced code block, as the guard of table pipes in
// formulas below reads it (line by line, not as the parser does): kept from
// line to line through the whole note.
const fenceLine = /^\s*(`{3,}|~{3,})/;
function nextFence(fence, line) {
  const f = line.match(fenceLine);
  if (!f) return fence;
  if (!fence) return f[1][0];
  return f[1][0] === fence ? null : fence;
}
// That state at the start of each line.
function lineFences(source) {
  const states = [];
  let fence = null;
  for (const line of source.split("\n")) {
    states.push(fence);
    fence = nextFence(fence, line);
  }
  states.push(fence);
  return states;
}
export function createParser() {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    breaks: false,
    highlight: highlightCode,
  })
    .use(footnote)
    .use(tasks, { enabled: false })
    .use(cjkFriendly);
  // Keep table delimiters inside math away from the table tokenizer without changing offsets.
  // The private character is chosen absent from the source and removed inside math tokens.
  md.core.ruler.before("block", "folio_math_tables", (state) => {
    let code = 0xe000;
    while (state.src.includes(String.fromCharCode(code)) && code < 0xf8ff)
      code++;
    const marker = String.fromCharCode(code);
    state.env.mathPipe = marker;
    let fence = null;
    state.src = state.src
      .split("\n")
      .map((line) => {
        if (fenceLine.test(line)) {
          fence = nextFence(fence, line);
          return line;
        }
        if (fence || !line.includes("|")) return line;
        return line.replace(
          /`[^`]*`|\\\([\s\S]*?\\\)|\$\$[^$]+\$\$|(?<!\d)\$(?!\s)[^$\n]*?(?<!\s)\$/g,
          (part) =>
            part[0] === "`" ? part : part.replace(/(?<!\\)\|/g, marker),
        );
      })
      .join("\n");
  });
  md.inline.ruler.before("escape", "folio_math", (state, silent) => {
    const start = state.pos,
      rest = state.src.slice(start);
    const delimiter = rest.startsWith("\\(")
      ? "\\("
      : rest.startsWith("$$")
        ? "$$"
        : rest[0] === "$"
          ? "$"
          : null;
    if (!delimiter) return false;
    if (
      delimiter === "$" &&
      (/\s/.test(rest[1] || " ") || /\d/.test(state.src[start - 1] || ""))
    )
      return false;
    const close = delimiter === "\\(" ? "\\)" : delimiter;
    let end = start + delimiter.length;
    while ((end = state.src.indexOf(close, end)) >= 0) {
      if (state.src[end - 1] !== "\\") break;
      end += close.length;
    }
    // An unclosed "$$" (being typed) is text: its second "$" does not open
    // a formula ("$$x^2$" is not "$" and "$x^2$").
    if (delimiter === "$$" && end < 0) {
      if (!silent) state.pending += "$$";
      state.pos = start + 2;
      return true;
    }
    if (
      end < 0 ||
      state.src.slice(start, end).includes("\n\n") ||
      (delimiter === "$" && /\s/.test(state.src[end - 1]))
    )
      return false;
    if (!silent) {
      const token = state.push("folio_math", "span", 0);
      token.content = state.src.slice(start + delimiter.length, end);
      token.markup = delimiter;
    }
    state.pos = end + close.length;
    return true;
  });
  md.block.ruler.before(
    "fence",
    "folio_math_block",
    (state, start, end, silent) => {
      const from = state.bMarks[start] + state.tShift[start],
        first = state.src.slice(from, state.eMarks[start]);
      const env = first.match(
        /^\\begin\{(align\*?|aligned|equation\*?|gather\*?|gathered)\}/,
      );
      const escaped = first.trim() === "\\\\[";
      const opening = escaped
        ? "\\\\["
        : first.startsWith("$$")
          ? "$$"
          : first.startsWith("\\[")
            ? "\\["
            : env?.[0] || null;
      if (!opening) return false;
      const close = escaped
        ? "\\\\]"
        : opening === "$$"
          ? "$$"
          : env
            ? "\\end{" + env[1] + "}"
            : "\\]";
      let text = first.slice(opening.length),
        line = start,
        closeIndex = text.indexOf(close);
      // Display math ends before a blank line, as in TeX: a "$$" typed at a
      // line's start must not take the notes below it up to the next one.
      const nextClose = (at) => {
        for (let k = at; k < end; k++) {
          const s = state.src
            .slice(state.bMarks[k] + state.tShift[k], state.eMarks[k])
            .trim();
          if (s) return s === close;
        }
        return false;
      };
      while (
        closeIndex < 0 &&
        line + 1 < end &&
        (state.bMarks[line + 1] + state.tShift[line + 1] <
          state.eMarks[line + 1] ||
          (first.trim() === opening && nextClose(line + 2)))
      ) {
        line++;
        text +=
          "\n" +
          state.src.slice(
            state.bMarks[line] + state.tShift[line],
            state.eMarks[line],
          );
        closeIndex = text.indexOf(close);
      }
      if (closeIndex < 0 || text.slice(closeIndex + close.length).trim())
        return false;
      if (
        escaped &&
        (!/\\[a-zA-Z]+/.test(text.slice(0, closeIndex)) ||
          text.slice(text.lastIndexOf("\n", closeIndex) + 1, closeIndex).trim())
      )
        return false;
      if (silent) return true;
      const token = state.push("folio_math_block", "div", 0);
      token.block = true;
      const body = text.slice(0, closeIndex);
      token.content = escaped
        ? escapedDisplayMath(body)
        : (env ? opening : "") + body + (env ? close : "");
      token.map = [start, line + 1];
      state.line = line + 1;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote", "list"] },
  );
  md.renderer.rules.folio_math_block = (tokens, index, _options, env) =>
    `<div class="math-block" ${attrs(tokens[index])}>${formulaMarkup(tokens[index].content.split(env.mathPipe).join("|"), true, env)}</div>\n`;
  md.core.ruler.after("inline", "folio_locations", (state) => {
    const offsets = lineOffsets(state.src);
    let headingIndex = 0;
    const slugFor = createSlugger();
    const inlineCursors = new Map();
    state.env.headings = [];
    state.env.editNonce = crypto.randomUUID();
    state.env.editBlocks = [];
    let enclosingMap = null;
    for (let i = 0; i < state.tokens.length; i++) {
      const token = state.tokens[i];
      if (token.map) enclosingMap = token.map;
      if (token.type === "inline" && !token.map && enclosingMap)
        token.map = [...enclosingMap];
      if (token.map) {
        const from = offsets[token.map[0]],
          to = offsets[token.map[1]] ?? state.src.length;
        token.attrSet("data-from", String(from));
        token.attrSet("data-to", String(to));
        if (
          token.type === "paragraph_open" &&
          /^\s*\$\$[ \t]*(?:\r?\n|$)/.test(state.src.slice(from, to))
        )
          token.attrJoin("class", "math-open");
        if (
          token.level === 0 &&
          [
            "paragraph_open",
            "heading_open",
            "bullet_list_open",
            "ordered_list_open",
            "blockquote_open",
            "table_open",
            "fence",
            "code_block",
            "folio_math_block",
            "hr",
          ].includes(token.type)
        ) {
          const key = state.env.editNonce + ":" + state.env.editBlocks.length;
          token.attrSet("data-folio-edit", key);
          state.env.editBlocks.push({ key, from, to, kind: token.type });
        }
        // A fenced code block's text, where the page shows it exactly as the
        // source has it (not in a list or a quote, not a diagram): direct
        // editing types into it (before its last line break, which the
        // closing fence needs).
        if (
          token.type === "fence" &&
          token.level === 0 &&
          !/^mermaid\b/i.test(token.info.trim())
        ) {
          const start = offsets[token.map[0] + 1];
          const end = (
            token.content
              ? [offsets[token.map[1] - 1], to]
              : [offsets[token.map[1] - 1]]
          ).find(
            (end) =>
              start !== undefined &&
              end >= start &&
              state.src.slice(start, end) === token.content,
          );
          if (end !== undefined)
            token.meta = { code: { from: start, to: end } };
        }
        // A table cell's "\|" reaches the inline parser as a plain "|" (the
        // table rule unescapes it): split such text at its pipes into
        // escapes, so each piece is found in the source again.
        if (
          token.type === "inline" &&
          /^t[hd]_open$/.test(state.tokens[i - 1]?.type) &&
          token.children?.some(
            (child) => child.type === "text" && child.content.includes("|"),
          )
        ) {
          const list = [];
          for (const child of token.children) {
            if (child.type !== "text" || !child.content.includes("|")) {
              list.push(child);
              continue;
            }
            child.content.split("|").forEach((piece, k) => {
              if (k) {
                const pipe = new state.Token("text_special", "", 0);
                pipe.content = "|";
                pipe.markup = "\\|";
                list.push(pipe);
              }
              if (piece) {
                const text = new state.Token("text", "", 0);
                text.content = piece;
                list.push(text);
              }
            });
          }
          token.children = list;
        }
        if (token.type === "inline") {
          const range = `${from}:${to}`;
          const inlineSource = state.src.slice(from, to);
          let cursor = inlineCursors.get(range) ?? from;
          const cell = /^t[hd]_open$/.test(state.tokens[i - 1]?.type)
            ? state.tokens[i - 1]
            : null;
          // The text starts after what begins its line (a list marker, ">",
          // "#"): a "1" or "*" there is not the text that follows it.
          if (!cell && cursor === from) {
            const stop = state.src.indexOf("\n", from),
              line = state.src
                .slice(from, stop < 0 || stop > to ? to : stop)
                .trimEnd(),
              first = token.content.split("\n")[0].trimEnd();
            if (first && line.endsWith(first))
              cursor = from + line.length - first.length;
          }
          // Where a piece of the text is in the source, from the cursor on:
          // as it is, or (over several lines of a quote or a list item)
          // with each line's beginning between; [start, end] or null.
          const loosely = (text, spaces = false) => {
            const exact = state.src.indexOf(text, cursor);
            if (exact >= 0 && exact + text.length <= to)
              return [exact, exact + text.length];
            if (!/[\n ]/.test(text)) return null;
            const pattern = text
              .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
              .replace(spaces ? /\n| /g : /\n/g, (ch) =>
                ch === "\n"
                  ? "\\n[ \\t]*(?:>[ \\t]*)*"
                  : "(?: |\\n[ \\t]*(?:>[ \\t]*)*)",
              );
            const re = new RegExp(pattern, "g");
            re.lastIndex = cursor;
            const m = re.exec(state.src);
            return m && m.index + m[0].length <= to
              ? [m.index, m.index + m[0].length]
              : null;
          };
          if (cell) {
            if (cursor === from && /^\s*\|/.test(inlineSource))
              cursor = from + inlineSource.indexOf("|") + 1;
            const pos = cursor + (state.src[cursor] === " " ? 1 : 0);
            cell.attrSet("data-cell-from", String(Math.min(pos, to)));
          }
          const spanStart = cursor;
          // Text is located by searching forward, so step over what is not
          // text first: a word in a tag attribute or a link's URL must not be
          // taken for the text that follows it.
          const links = [];
          const skipTo = (end) => {
            if (end > cursor && end <= to) cursor = end;
          };
          for (const child of token.children || []) {
            if (child.type === "html_inline") {
              const relative = inlineSource.indexOf(
                child.content,
                cursor - from,
              );
              if (relative >= 0) skipTo(from + relative + child.content.length);
              continue;
            }
            if (child.type === "link_open") {
              const marker = child.markup === "autolink" ? "<" : "[";
              const at =
                child.markup === "linkify"
                  ? -1
                  : state.src.indexOf(marker, cursor);
              links.push(at >= cursor && at < to ? at : -1);
              if (links.at(-1) >= 0) skipTo(at + 1);
              continue;
            }
            if (child.type === "link_close") {
              const open = links.pop();
              if (open < 0 || open === undefined) continue;
              if (child.markup === "autolink") {
                const end = state.src.indexOf(">", cursor);
                if (end >= 0) skipTo(end + 1);
              } else {
                const close = closingBracket(state.src, open, to),
                  end = close < 0 ? -1 : linkEnd(state.src, close, to);
                if (end > 0) skipTo(end);
              }
              continue;
            }
            if (child.type === "image" && child.info.startsWith("html")) {
              // An `<img>` tag (image-layout.js): stepped over as HTML is.
              const relative = inlineSource.indexOf(
                child.markup,
                cursor - from,
              );
              if (relative >= 0) skipTo(from + relative + child.markup.length);
              continue;
            }
            if (child.type === "image") {
              const at = state.src.indexOf("![", cursor),
                close = at < 0 ? -1 : closingBracket(state.src, at + 1, to),
                end = close < 0 ? -1 : linkEnd(state.src, close, to);
              if (end > 0) skipTo(end);
              continue;
            }
            if (child.type === "text" || child.type === "code_inline") {
              const relative = inlineSource.indexOf(
                child.content,
                cursor - from,
              );
              const at = relative < 0 ? -1 : from + relative;
              if (
                child.content &&
                at >= cursor &&
                at + child.content.length <= to
              ) {
                child.meta = { from: at, to: at + child.content.length };
                cursor = at + child.content.length;
              } else if (child.type === "code_inline" && child.content) {
                // Code over several lines (its line breaks read as spaces):
                // stepped over, so that the text after it is not found in it.
                const span = loosely(child.content, true);
                if (span) skipTo(span[1]);
              }
            } else if (child.type === "footnote_ref") {
              // "[^label]", or a footnote written in place: "^[...]".
              const label = child.meta?.label;
              if (label !== undefined) {
                const at = state.src.indexOf("[^" + label + "]", cursor);
                if (at >= 0) skipTo(at + label.length + 3);
              } else {
                const at = state.src.indexOf("^[", cursor),
                  close = at < 0 ? -1 : closingBracket(state.src, at + 1, to);
                if (close > 0) skipTo(close + 1);
              }
            } else if (child.type === "text_special" && child.markup) {
              // An escape or entity ("\|", "&amp;") stays a token of its own
              // with its source span: joined into the text around it, the
              // text would match nothing in the source and lose its place.
              const relative = inlineSource.indexOf(
                child.markup,
                cursor - from,
              );
              const at = relative < 0 ? -1 : from + relative;
              if (at >= cursor && at + child.markup.length <= to) {
                child.type = "folio_escape";
                child.meta = { from: at, to: at + child.markup.length };
                cursor = child.meta.to;
              }
            } else if (child.type === "folio_math") {
              const relative = inlineSource.indexOf(
                child.markup + child.content,
                cursor - from,
              );
              const at = relative < 0 ? -1 : from + relative;
              if (at >= cursor && at < to) {
                child.meta = {
                  from: at,
                  to: at + child.content.length + child.markup.length * 2,
                };
                cursor = child.meta.to;
              } else {
                // A formula over several quoted lines: stepped over.
                const span = loosely(
                  child.markup + child.content + child.markup,
                );
                if (span) skipTo(span[1]);
              }
            }
          }
          if (cell) {
            for (let p = cursor; p < to; p++)
              if (state.src[p] === "|" && state.src[p - 1] !== "\\") {
                cursor = p + 1;
                break;
              }
          }
          inlineCursors.set(range, cursor);
          markInlineSpans(state.src, token.children || [], spanStart, to);
        }
      }
      if (token.type === "heading_open") {
        const label = (state.tokens[i + 1]?.content || "")
          .split(state.env.mathPipe)
          .join("|");
        const plain = (state.tokens[i + 1]?.children || [])
          .filter((child) => child.type !== "html_inline")
          .map(
            (child) => child.content || (child.type === "softbreak" ? " " : ""),
          )
          .join("");
        // Shared with the main process's link index (desktop/slug.mjs).
        const slug = slugFor(
          (state.tokens[i + 1]?.children || []).some(
            (child) => child.type === "html_inline",
          )
            ? plain
            : label,
        );
        token.attrSet("id", slug);
        token.attrSet("data-heading", String(headingIndex++));
        state.env.headings.push({
          label,
          id: slug,
          level: Number(token.tag[1]),
          from: Number(token.attrGet("data-from")),
        });
      }
    }
    markTitle(state);
  });
  for (const name of ["fence", "code_block"]) {
    const original = md.renderer.rules[name];
    md.renderer.rules[name] = (tokens, i, options, env, renderer) => {
      const code = tokens[i].meta?.code,
        html = original(tokens, i, options, env, renderer).replace(
          /^<pre/,
          `<pre ${attrs(tokens[i])}`,
        );
      return code
        ? html.replace(
            "<code",
            () =>
              `<code data-text-from="${code.from}" data-text-to="${code.to}"`,
          )
        : html;
    };
  }
  md.renderer.rules.text = (tokens, i) => {
    const t = tokens[i],
      content = escape(t.content);
    // Task lists strip "[ ] " from the item's first text after it was located.
    const from = t.meta && t.meta.to - t.content.length;
    return t.meta && from >= t.meta.from
      ? `<span data-text-from="${from}" data-text-to="${t.meta.to}">${content}</span>`
      : content;
  };
  // HTML written in the note cannot claim a place in the source: those
  // marks are the parser's own.
  const ownMarks =
    /\sdata-(?:from|to|text-from|text-to|cell-from|heading|fold-key|src-[\w-]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi;
  for (const name of ["html_inline", "html_block"]) {
    const original = md.renderer.rules[name];
    md.renderer.rules[name] = (tokens, i, options, env, renderer) => {
      const token = tokens[i];
      if (!/\sdata-/i.test(token.content))
        return original(tokens, i, options, env, renderer);
      const content = token.content;
      token.content = content.replace(ownMarks, "");
      try {
        return original(tokens, i, options, env, renderer);
      } finally {
        token.content = content;
      }
    };
  }
  md.renderer.rules.folio_escape = (tokens, i) => {
    const t = tokens[i];
    return `<span class="md-escape" data-src-from="${t.meta.from}" data-src-to="${t.meta.to}">${escape(t.content)}</span>`;
  };
  const codeInline = md.renderer.rules.code_inline;
  md.renderer.rules.code_inline = (tokens, i, options, env, self) => {
    const t = tokens[i];
    if (t.meta) {
      t.attrSet("data-text-from", String(t.meta.from));
      t.attrSet("data-text-to", String(t.meta.to));
    }
    return codeInline(tokens, i, options, env, self);
  };
  md.renderer.rules.folio_math = (tokens, i, _options, env) => {
    const t = tokens[i],
      range = t.meta ? `data-from="${t.meta.from}" data-to="${t.meta.to}"` : "";
    return `<span class="formula" ${range}>${formulaMarkup(t.content.split(env.mathPipe).join("|"), t.markup === "$$", env)}</span>`;
  };
  imageLayout(md);
  return md;
}
// Source spans of inline markup (emphasis, links, images, inline code), so a
// copy from the preview can keep whole constructs and drop cut-off markers.
// data-src-from/to cover the markers; data-src-inner-* the content between
// them. Found by a forward scan anchored on the already located text leaves;
// any mismatch (escapes, entities) stops the scan and leaves the rest unmarked.
const pairedMarkup = new Set(["strong", "em", "s", "mark", "ins"]);
function markInlineSpans(src, children, from, to) {
  let cursor = from;
  const open = [];
  const find = (text, limit = to) => {
    const at = src.indexOf(text, cursor);
    return at >= cursor && at + text.length <= limit ? at : -1;
  };
  const span = (token, outer, inner) => {
    token.attrSet("data-src-from", String(outer[0]));
    token.attrSet("data-src-to", String(outer[1]));
    token.attrSet("data-src-inner-from", String(inner[0]));
    token.attrSet("data-src-inner-to", String(inner[1]));
  };
  for (const child of children) {
    const kind = child.type.replace(/_(open|close)$/, "");
    if (child.meta) {
      if (child.meta.from < cursor) return;
      if (child.type === "code_inline") {
        const start = src.lastIndexOf(child.markup, child.meta.from),
          end = src.indexOf(child.markup, child.meta.to);
        if (start < cursor || end < 0 || end + child.markup.length > to) return;
        span(
          child,
          [start, end + child.markup.length],
          [child.meta.from, child.meta.to],
        );
        cursor = end + child.markup.length;
      } else cursor = child.meta.to;
    } else if (child.type === "text" || child.type === "code_inline") {
      if (child.content) return;
    } else if (child.type === "html_inline") {
      const at = find(child.content);
      if (at < 0) return;
      cursor = at + child.content.length;
    } else if (child.type === "image" && child.info.startsWith("html")) {
      const at = find(child.markup);
      if (at < 0) return;
      const end = at + child.markup.length;
      span(child, [at, end], [at, end]);
      cursor = end;
    } else if (child.type === "image") {
      const at = find("!["),
        close = at < 0 ? -1 : closingBracket(src, at + 1, to),
        end = close < 0 ? -1 : linkEnd(src, close, to);
      if (end < 0) return;
      span(child, [at, end], [at + 2, close]);
      cursor = end;
    } else if (pairedMarkup.has(kind) || kind === "link") {
      const autolink = child.markup === "autolink",
        linkify = child.markup === "linkify";
      if (child.nesting === 1) {
        const marker =
          kind === "link"
            ? autolink
              ? "<"
              : linkify
                ? ""
                : "["
            : child.markup;
        const at = marker ? find(marker) : cursor;
        if (at < 0) return;
        cursor = at + marker.length;
        open.push({ child, at, inner: cursor });
      } else {
        const entry = open.pop();
        if (!entry || entry.child.type !== kind + "_open") return;
        let inner = cursor,
          end;
        if (kind !== "link") {
          inner = find(child.markup);
          end = inner < 0 ? -1 : inner + child.markup.length;
        } else if (autolink) {
          inner = find(">");
          end = inner < 0 ? -1 : inner + 1;
        } else if (linkify) end = inner;
        else {
          inner = find("]");
          end = inner < 0 ? -1 : linkEnd(src, inner, to);
        }
        if (end < 0) return;
        span(entry.child, [entry.at, end], [entry.inner, inner]);
        cursor = end;
      }
    }
  }
}
// Index of the "]" closing the label that opens at `open` ("[").
function closingBracket(src, open, limit) {
  for (let i = open + 1, depth = 1; i < limit; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === "[") depth++;
    else if (src[i] === "]" && !--depth) return i;
  }
  return -1;
}
// End of a link after its label's "]": "(dest title)", "[ref]" or nothing.
function linkEnd(src, close, limit) {
  if (src[close + 1] === "[") {
    const end = src.indexOf("]", close + 2);
    return end < 0 || end >= limit ? -1 : end + 1;
  }
  if (src[close + 1] !== "(") return close + 1;
  for (let i = close + 2, depth = 1, angle = false; i < limit; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === "<") angle = true;
    else if (src[i] === ">") angle = false;
    else if (angle) continue;
    else if (src[i] === "(") depth++;
    else if (src[i] === ")" && !--depth) return i + 1;
  }
  return -1;
}
function attrs(t) {
  return (t.attrs || []).map(([k, v]) => `${k}="${escape(v)}"`).join(" ");
}
// Front matter at the very top (YAML between `---` lines) reads as a small
// folded card of the note's properties, not as a rule and a heading.
const FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
// How much of `source` its front matter takes (0: none). A closing line
// anywhere below makes a note that starts with `---` take it.
export const frontMatterLength = (source) =>
  source.startsWith("---") ? (FRONT.exec(source)?.[0].length ?? 0) : 0;
function frontMatter(md) {
  md.block.ruler.before(
    "table",
    "front_matter",
    (state, start, _end, silent) => {
      if (start !== 0 || state.bMarks[0] !== 0) return false;
      const m = FRONT.exec(state.src);
      if (!m) return false;
      if (silent) return true;
      const lines = m[0].replace(/\r?\n$/, "").split("\n").length;
      const token = state.push("front_matter", "details", 0);
      token.content = m[1];
      token.meta = { heading: leadingHeading(state.src)?.title ?? null };
      token.map = [0, lines];
      token.block = true;
      state.line = lines;
      return true;
    },
  );
  md.renderer.rules.front_matter = (tokens, i, _o, _env, self) =>
    propertiesCard(tokens[i].content, {
      attrs: self.renderAttrs(tokens[i]),
      heading: tokens[i].meta?.heading ?? null,
    });
}
const parser = createParser().use(frontMatter);
const outlineParser = createParser()
  .use(frontMatter)
  .set({ html: true, linkify: false });
outlineParser.renderer.rules.html_inline = () => "";
outlineParser.renderer.rules.image = (tokens, i) => escape(tokens[i].content);
// The outline is rebuilt on every tab switch; a long note's 100+ headings each
// went through the parser and the sanitizer again (30–100 ms a switch). A
// label renders the same until KaTeX arrives, so that is part of the key.
const headingLabels = new Map();
export function renderHeadingLabel(label) {
  const key = (katex ? "1" : "0") + label;
  let html = headingLabels.get(key);
  if (html === undefined) {
    html = renderHeadingLabelUncached(label);
    if (headingLabels.size >= 4000) headingLabels.clear();
    headingLabels.set(key, html);
  }
  return html;
}
function renderHeadingLabelUncached(label) {
  const env = {};
  const html = outlineParser
    .renderInline(label, env)
    .split(env.mathPipe)
    .join("|");
  return DOMPurify.sanitize(html, {
    ADD_TAGS: ["annotation", "semantics"],
    ADD_ATTR: ["encoding"],
    ADD_URI_SAFE_ATTR: ["d"],
    FORBID_TAGS: ["a", "img", "input", "button"],
    ALLOW_DATA_ATTR: false,
  });
}
export function parseHeadings(source) {
  const env = {};
  parser.parse(source, env);
  return env.headings || [];
}

// A note's top-level blocks, each rendered on its own (src/incremental-render.js
// puts only the blocks an edit touched in the page again). A block renders
// the same whatever is around it unless the note has what reaches across
// blocks: link reference definitions, footnotes, or HTML that leaves an
// element open; such a note is not split.
const continuing = new Set([
  // Lists, indented code and quotes may go on past a blank line (a list
  // item, indented text, a lazy line after it).
  "bullet_list_open",
  "ordered_list_open",
  "code_block",
  "blockquote_open",
  "html_block",
]);
// A display formula opened on a line of its own looks past a blank line for
// its closing line (folio_math_block), whether it is a formula in the end
// or not, and also when it is checked for as the end of a paragraph.
const mathOpening =
  /^(?:\$\$|\\\\?\[|\\begin\{(?:align\*?|aligned|equation\*?|gather\*?|gathered)\})$/;
// Elements whose contents the HTML parser reads its own way.
const opaque =
  /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext|template|select|svg|math|object|frameset|frame|head|body|html|image)$/;
const voidTags = new Set(
  "area base br col embed hr img input link meta source track wbr".split(" "),
);
const htmlTag =
  /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/y;
// The HTML written in a block closes all it opens, so nothing of it reaches
// the blocks after it (an open <b> would be carried into the next paragraph).
// Anything unusual counts as reaching.
export function closedHtml(html) {
  const open = [];
  for (let at = html.indexOf("<"); at >= 0; at = html.indexOf("<", at + 1)) {
    if (html.startsWith("<!--", at)) {
      const end = html.indexOf("-->", at + 4);
      if (end < 0) return false;
      at = end + 2;
      continue;
    }
    htmlTag.lastIndex = at;
    const m = htmlTag.exec(html);
    if (!m) {
      if (/[a-zA-Z/!?]/.test(html[at + 1] || "")) return false;
      continue;
    }
    const name = m[2].toLowerCase();
    if (opaque.test(name)) return false;
    if (m[1]) {
      if (open.pop() !== name) return false;
    } else if (!voidTags.has(name)) open.push(name);
    at += m[0].length - 1;
  }
  return !open.length;
}
// The items of a list, or the body rows of a table, where an edit to one of
// them may render only it again (incremental-render.js): for each, how many
// formulas it holds and whether it renders on its own (no heading; HTML in
// it closes all it opens, no <details>); and whether the list is tight (its
// items' paragraphs hidden), null if it has no such paragraph.
const listOpen = new Set(["bullet_list_open", "ordered_list_open"]);
function blockParts(tokens, first, end) {
  const type = tokens[first].type,
    list = listOpen.has(type);
  if (!list && type !== "table_open") return {};
  const level = tokens[first].level + (list ? 1 : 2),
    opening = list ? "list_item_open" : "tr_open";
  const parts = [];
  let tight = null,
    body = list,
    part = null;
  for (let i = first; i < end; i++) {
    const t = tokens[i];
    if (t.type === "tbody_open") body = true;
    else if (t.type === opening && t.level === level && body)
      parts.push((part = { formulas: 0, html: "", heading: false }));
    else if (list && t.type === "paragraph_open" && t.level === level + 1)
      tight = t.hidden;
    if (!part) continue;
    if (t.type === "folio_math_block") part.formulas++;
    else if (t.type === "html_block") part.html += t.content;
    else if (t.type === "heading_open") part.heading = true;
    else if (t.type === "inline")
      for (const child of t.children || [])
        if (child.type === "folio_math") part.formulas++;
        else if (child.type === "html_inline") part.html += child.content;
  }
  return {
    parts: parts.map(({ formulas, html, heading }) => ({
      formulas,
      alone:
        !heading && (!html || (closedHtml(html) && !/<details\b/i.test(html))),
    })),
    tight: list ? tight : undefined,
  };
}
// Token index ranges [first, end) of the top-level blocks.
function blockGroups(tokens) {
  const groups = [];
  for (let i = 0; i < tokens.length;) {
    let j = i;
    if (tokens[i].nesting === 1)
      for (let depth = 1; depth > 0 && j + 1 < tokens.length;)
        depth += tokens[++j].nesting;
    groups.push([i, j + 1]);
    i = j + 1;
  }
  return groups;
}
// The blocks of parsed `tokens`, each with its place in the source, what in
// it matters to the page around it, and its HTML; null when they cannot be
// rendered apart.
function splitBlocks(source, tokens, env, fences = lineFences(source)) {
  if (
    /[\r\0]/.test(source) ||
    env.footnotes ||
    (env.references && Object.keys(env.references).length)
  )
    return null;
  const offsets = lineOffsets(source);
  const groups = blockGroups(tokens),
    blocks = [];
  for (const [first, end] of groups) {
    const token = tokens[first];
    if (!token.map || token.level !== 0) return null;
    let heading = false,
      html = "";
    for (let i = first; i < end; i++) {
      const t = tokens[i];
      if (t.type === "heading_open") heading = true;
      else if (t.type === "html_block") html += t.content;
      else if (t.type === "inline")
        for (const child of t.children || [])
          if (child.type === "html_inline") html += child.content;
    }
    if (html && !closedHtml(html)) return null;
    const items = blockParts(tokens, first, end);
    blocks.push({
      ...items,
      from: offsets[token.map[0]],
      to: offsets[token.map[1]] ?? source.length,
      line: token.map[0],
      endLine: token.map[1],
      fence: fences[token.map[0]],
      type: token.type,
      continues:
        continuing.has(token.type) ||
        source
          .slice(offsets[token.map[0]], offsets[token.map[1]] ?? source.length)
          .split("\n")
          .some((line) => mathOpening.test(line.trim())),
      heading,
      frontMatter: token.type === "front_matter",
      details: /<details\b/i.test(html),
    });
  }
  // Rendered in order, as the whole note would be (formulas are numbered).
  groups.forEach(([first, end], i) => {
    const formulas = env.mathFragments.length;
    blocks[i].html = parser.renderer.render(
      tokens.slice(first, end),
      parser.options,
      env,
    );
    blocks[i].formulas = env.mathFragments.length - formulas;
  });
  return blocks;
}
// Parses the whole source, or (`window`) its top-level blocks from
// `window.line` on, until `window.stop(offset)` is true at the start of one:
// the blocks from there on are those of the note before the edit (or
// "abort": too much to parse again). `window.end` is set to that offset.
function parseWindow(source, env, window) {
  if (!window) return parser.parse(source, env);
  const parsed = window.parsed ?? blockWindow(source, env, window);
  if (!parsed || parsed.used) return null;
  parsed.used = true;
  for (const rule of parsed.after) rule.fn(parsed.state);
  return parsed.state.tokens;
}
// The block phase of parseWindow: the window's top-level blocks as tokens
// whose text is not parsed yet, and the core rules that would parse it.
function blockWindow(source, env, window) {
  const state = new parser.core.State(source, parser, env);
  const rules = parser.core.ruler.__rules__.filter((rule) => rule.enabled);
  const at = rules.findIndex((rule) => rule.name === "block");
  for (const rule of rules.slice(0, at)) rule.fn(state);
  // As markdown-it's top level (ParserBlock#tokenize) goes from block to block.
  const block = new parser.block.State(state.src, parser, env, state.tokens);
  const blockRules = parser.block.ruler.getRules("");
  const last = block.lineMax;
  window.end = source.length;
  window.fences = lineFences(source);
  for (let line = window.line; line < last;) {
    line = block.skipEmptyLines(line);
    if (line >= last) break;
    const verdict = window.stop(block.bMarks[line]);
    if (verdict === "abort") return null;
    // An old block starts here, and the pipe guard reads the lines from
    // here on as before.
    if (verdict && verdict.fence === window.fences[line]) {
      window.end = block.bMarks[line];
      break;
    }
    block.line = line;
    if (
      !blockRules.some((rule) => rule(block, line, last, false)) ||
      block.line <= line ||
      block.level
    )
      return null;
    line = block.line;
  }
  return { state, block, after: rules.slice(at + 1), used: false };
}
// The blocks' HTML without the page's work on it (for tests): the whole
// note, or a window as parseWindow takes it.
export function blockPieces(source, window = null) {
  const env = { mathFragments: [], deferMath: true };
  const tokens = parseWindow(source, env, window);
  const blocks = tokens && splitBlocks(source, tokens, env, window?.fences);
  return (
    blocks &&
    blocks.map((block) => ({
      ...block,
      html: block.html.split(env.mathPipe).join("|"),
    }))
  );
}
// Each block's nodes, from the markers put between the blocks' HTML; null
// if a marker is not where it was put (HTML that reached across blocks).
function collectBlocks(fragment, nonce, blocks) {
  const nodes = blocks.map(() => []);
  let at = -1;
  for (const node of [...fragment.childNodes]) {
    if (
      node.nodeType === 1 &&
      node.tagName === "DIV" &&
      node.getAttribute("data-folio-block") === nonce
    ) {
      node.remove();
      at++;
    } else if (at < 0 || at >= blocks.length) return null;
    else nodes[at].push(node);
  }
  if (at !== blocks.length) return null;
  return blocks.map(({ html, ...block }, i) => ({
    ...block,
    size: html.length,
    nodes: nodes[i],
  }));
}
const blockMarks = (blocks, nonce) => {
  const mark = `<div data-folio-block="${nonce}"></div>`;
  return mark + blocks.map((block) => block.html).join(mark) + mark;
};
// The note's title: its level-one heading when that is the first block
// after the front matter and the note has no other level-one heading (as
// desktop/note-names.mjs leadingHeading reads the note's one name). It is
// the page's title, not a section: shown unfolded and left out of the
// outline. Its entry in `env.headings` gets `title: true`. Only a parse of
// the whole note can tell (a window of blocks, incremental-render.js, starts
// further down).
function isAnchorParagraphTokens(tokens, openIdx) {
  if (tokens[openIdx]?.type !== "paragraph_open") return false;
  const inline = tokens[openIdx + 1];
  if (inline?.type !== "inline" || !inline.children?.length) return false;
  let anchors = 0;
  for (let i = 0; i < inline.children.length; i++) {
    const child = inline.children[i];
    if (child.type === "text" && !child.content.trim()) continue;
    if (child.type === "softbreak") continue;
    if (
      child.type === "html_inline" &&
      /^<a\s[^>]*\b(?:id|name)\s*=/i.test(child.content) &&
      /^<\/a\s*>$/i.test(inline.children[i + 1]?.content || "")
    ) {
      anchors++;
      i++;
      continue;
    }
    if (
      child.type === "html_inline" &&
      /^<a\s[^>]*\b(?:id|name)\s*=[^>]*><\/a\s*>$/i.test(child.content)
    ) {
      anchors++;
      continue;
    }
    return false;
  }
  return anchors > 0;
}
function markTitle(state) {
  let idx = 0;
  while (idx < state.tokens.length) {
    const tok = state.tokens[idx];
    if (tok.level !== 0 || tok.nesting === -1 || tok.type === "inline") {
      idx++;
      continue;
    }
    if (tok.type === "front_matter") {
      idx++;
      continue;
    }
    if (isAnchorParagraphTokens(state.tokens, idx)) {
      idx += 3;
      continue;
    }
    break;
  }
  const first = state.tokens[idx];
  if (first?.type !== "heading_open" || first.tag !== "h1" || !first.map)
    return;
  if (
    state.tokens.filter(
      (t) => t.level === 0 && t.type === "heading_open" && t.tag === "h1",
    ).length > 1
  )
    return;
  const heading = state.env.headings[Number(first.attrGet("data-heading"))];
  if (heading) heading.title = true;
}
// The text of a section's block count (shown when it is folded).
export const sectionSummary = (count) =>
  count === 1 ? t("1 块") : t("{count} 块", { count });
// A top-level section whose last block is a thematic break, after at least
// one other block, ends its guide line in that break (style.css).
export function markRailJoin(section) {
  const body = section.querySelector(":scope > .section-body");
  const blocks = body
    ? [...body.children].filter((c) => !c.classList.contains("anchor-only"))
    : [];
  const last = blocks.at(-1);
  section.classList.toggle(
    "rail-join",
    blocks.length > 1 &&
      last.tagName === "HR" &&
      !last.classList.contains("footnotes-sep"),
  );
}
// What else renders a note: a block rendered under other settings is not
// the same.
export const renderSettings = (source) =>
  (cjkEmphasis ? "c" : "") +
  (highlighterReady() && mayContainCode(source) ? "h" : "");
// The blocks of `source` from line `line` on, until `stop` finds the rest
// of the note as it was before (parseWindow), rendered for the page as
// renderMarkdown renders a note; null if they cannot be rendered apart.
// `parsed`: the window's blocks from parseBlocks, if renderParts did not
// take them.
export function renderBlocks(
  source,
  fileId,
  { line, stop, deferMath = false, interactiveTasks = false, parsed = null },
) {
  if (parsed?.used) parsed = null;
  const env = parsed?.state.env ?? { mathFragments: [], deferMath };
  const window = parsed?.window ?? { line, stop };
  window.parsed = parsed;
  const tokens = parseWindow(source, env, window);
  const pieces = tokens && splitBlocks(source, tokens, env, window.fences);
  if (!pieces) return null;
  const nonce = crypto.randomUUID();
  const { fragment, deferred } = finishHtml(blockMarks(pieces, nonce), env, {
    deferMath,
    interactiveTasks,
    fileId,
  });
  const blocks = collectBlocks(fragment, nonce, pieces);
  return blocks && { blocks, formulas: deferred, end: window.end };
}

// The window renderBlocks would render, parsed into blocks but its text not
// yet (incremental-render.js looks whether only some items of a list or rows
// of a table changed): given to renderParts, or to renderBlocks. Null if it
// cannot be parsed apart.
export function parseBlocks(source, { line, stop, deferMath = false }) {
  const env = { mathFragments: [], deferMath };
  const window = { line, stop };
  const parsed = blockWindow(source, env, window);
  if (!parsed) return null;
  const { state, block } = parsed;
  // Where a line starts (the line after the last: the end).
  const at = (n) => (n < block.lineMax ? block.bMarks[n] : source.length);
  const tokens = state.tokens;
  const blocks = blockGroups(tokens).map(([first, end]) => {
    const token = tokens[first],
      found = {
        first,
        end,
        type: token.type,
        tag: token.tag,
        from: at(token.map[0]),
        to: at(token.map[1]),
        parts: null,
      };
    const list = listOpen.has(token.type);
    if (!list && token.type !== "table_open") return found;
    found.parts = [];
    for (let i = first, body = list; i < end; i++) {
      const t = tokens[i];
      if (t.type === "tbody_open") {
        body = true;
        found.body = at(t.map[0]);
      } else if (
        t.type === (list ? "list_item_open" : "tr_open") &&
        t.level === token.level + (list ? 1 : 2) &&
        body
      )
        found.parts.push({ first: i, from: at(t.map[0]), to: at(t.map[1]) });
      else if (
        list &&
        t.type === "paragraph_open" &&
        t.level === token.level + 2
      )
        found.tight = t.hidden;
    }
    found.tight ??= list ? null : undefined;
    return found;
  });
  // The fence state (lineFences) after the lines from `from` to `to`, read
  // from the state at `from` in this text: as `text` would read them.
  const fenceAfter = (text, from, to) => {
    let low = 0,
      high = block.lineMax;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (block.bMarks[mid] <= from) low = mid;
      else high = mid - 1;
    }
    let fence = window.fences[low];
    for (const line of text.slice(block.bMarks[low], to).split("\n"))
      fence = nextFence(fence, line);
    return fence;
  };
  return Object.assign(parsed, { window, blocks, end: window.end, fenceAfter });
}
// The tokens of items `from` to `to` of block `index` of `parsed`, between
// those opening and closing the list (the table and its body), their text
// parsed; null if they do not render on their own (blockParts).
function partTokens(parsed, index, from, to) {
  if (parsed.used) return null;
  parsed.used = true;
  const { state } = parsed,
    env = state.env,
    all = state.tokens,
    block = parsed.blocks[index],
    list = listOpen.has(block.type);
  let end = to < block.parts.length ? block.parts[to].first : block.end - 1;
  if (!list)
    while (to >= block.parts.length && all[end].type !== "tbody_close") end--;
  const body = list
    ? []
    : all.slice(block.first, block.end).filter((t) => /^tbody_/.test(t.type));
  const tokens = [
    all[block.first],
    ...body.slice(0, 1),
    ...(from < to ? all.slice(block.parts[from].first, end) : []),
    ...body.slice(1),
    all[block.end - 1],
  ];
  if (!list && body.length !== 2) return null;
  state.tokens = tokens;
  for (const rule of parsed.after) rule.fn(state);
  if (
    env.footnotes ||
    (env.references && Object.keys(env.references).length) ||
    tokens.some((t) => t.type === "heading_open")
  )
    return null;
  const { parts } = blockParts(tokens, 0, tokens.length);
  if (parts.length !== to - from || parts.some((part) => !part.alone))
    return null;
  return tokens;
}
// For tests: the HTML of those items as the renderer gives it (renderParts
// takes it on), and what blockParts records of them.
export function partPieces(parsed, index, from, to) {
  const tokens = partTokens(parsed, index, from, to);
  if (!tokens) return null;
  const env = parsed.state.env;
  return {
    html: parser.renderer
      .render(tokens, parser.options, env)
      .split(env.mathPipe)
      .join("|"),
    parts: blockParts(tokens, 0, tokens.length).parts,
  };
}
// Items `from` to `to` of block `index` of `parsed` (parseBlocks), rendered
// for the page as the whole block would render them: the list or table
// element (its attributes those of the whole) and, in it, the items' or rows'
// elements, with what blockParts records of them. Null if they cannot be
// rendered apart.
export function renderParts(
  source,
  parsed,
  index,
  from,
  to,
  fileId,
  { interactiveTasks = false } = {},
) {
  const tokens = partTokens(parsed, index, from, to);
  if (!tokens) return null;
  const env = parsed.state.env,
    block = parsed.blocks[index],
    list = listOpen.has(block.type);
  const { parts } = blockParts(tokens, 0, tokens.length);
  const html = parser.renderer.render(tokens, parser.options, env);
  const { fragment, deferred } = finishHtml(html, env, {
    deferMath: env.deferMath,
    interactiveTasks,
    fileId,
  });
  const elements = [...fragment.children];
  if (elements.length !== 1) return null;
  const container = list
    ? elements[0]
    : elements[0].querySelector(":scope > table");
  const host = list ? container : container?.tBodies[0];
  if (
    !container ||
    container.tagName !== block.tag.toUpperCase() ||
    !host ||
    host.children.length !== to - from ||
    [...host.children].some((el) => el.tagName !== (list ? "LI" : "TR"))
  )
    return null;
  const text = source.slice(
    block.parts[from]?.from ?? 0,
    block.parts[to - 1]?.to ?? 0,
  );
  return {
    container,
    body: list ? null : host,
    nodes: [...host.children],
    parts,
    formulas: deferred,
    size: html.length,
    opens: text.split("\n").some((line) => mathOpening.test(line.trim())),
  };
}
export function renderMarkdown(source, fileId = null, options = {}) {
  const {
    deferMath = false,
    interactiveTasks = false,
    // Typeset deferred formulas as they come near the view (always for small
    // views such as the link preview; by size for the reader).
    progressive = null,
    // A source that was generated from another text (a diff): its positions
    // map back to that text, and nothing in it is edited in place.
    mapPosition = null,
    // Long code blocks show in full instead of folded.
    expandCode = false,
    // The source is a slice of a note starting here (a tab's preview card):
    // positions point into the whole note.
    base = 0,
    // Return the top-level blocks with their nodes (incremental-render.js).
    blocks: split = false,
  } = options;
  const env = { mathFragments: [], deferMath };
  const tokens = parser.parse(source, env);
  const pieces =
    split && !mapPosition && !base ? splitBlocks(source, tokens, env) : null;
  const nonce = pieces && crypto.randomUUID();
  const { template, fragment, deferred } = finishHtml(
    pieces
      ? blockMarks(pieces, nonce)
      : parser.renderer.render(tokens, parser.options, env),
    env,
    { deferMath, interactiveTasks, fileId, expandCode },
  );
  const blocks = pieces && collectBlocks(fragment, nonce, pieces);
  if (pieces && !blocks)
    return renderMarkdown(source, fileId, { ...options, blocks: false });
  return finishNote(source, template, env, {
    deferMath,
    progressive,
    mapPosition,
    base,
    deferred,
    blocks,
  });
}
// Sanitizes rendered HTML and does the page's own work on it: formulas,
// tables, task boxes, images, links, code blocks, editing places. Each of
// these is done to a block on its own.
function finishHtml(
  raw,
  env,
  { deferMath, interactiveTasks, fileId, expandCode = false },
) {
  raw = raw.split(env.mathPipe).join("|");
  const clean = DOMPurify.sanitize(raw, {
    RETURN_DOM_FRAGMENT: true,
    ADD_TAGS: ["annotation", "semantics"],
    ADD_ATTR: ["encoding"],
    // SVG path data is geometry, not a URL (KaTeX stretchy arrows/accents).
    ADD_URI_SAFE_ATTR: ["d"],
    FORBID_TAGS: [
      "style",
      "iframe",
      "form",
      "button",
      "textarea",
      "select",
      "video",
      "audio",
      "object",
      "embed",
    ],
    FORBID_ATTR: [
      "srcset",
      "autofocus",
      "contenteditable",
      "formaction",
      "form",
      "name",
    ],
    ALLOW_DATA_ATTR: true,
    ALLOWED_URI_REGEXP:
      /^(?:(?:https?|mailto|tel):|[a-z]:[\\/]|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  });
  const template = document.createElement("template");
  template.content.append(clean);
  // Sanitize generated math once, then clone it. Author HTML still goes through
  // the full sanitizer; only per-render unpredictable markers accept cached math.
  const formulas = new Map(
    env.mathFragments.map((formula) => [formula.key, formula]),
  );
  const deferred = new Map();
  // This stable marker is internal, never accepted from authored HTML.
  for (const element of template.content.querySelectorAll("[data-folio-math]"))
    element.removeAttribute("data-folio-math");
  for (const marker of template.content.querySelectorAll(
    "[data-folio-formula]",
  )) {
    const formula = formulas.get(marker.getAttribute("data-folio-formula"));
    marker.removeAttribute("data-folio-formula");
    if (!formula) continue;
    if (deferMath) {
      deferred.set(formula.sourceKey, formula);
      marker.setAttribute("data-folio-math", formula.sourceKey);
      marker.textContent = formula.source;
    } else marker.replaceWith(formulaFragment(formula.source, formula.display));
  }
  decorateTextColors(template.content);
  for (const table of template.content.querySelectorAll("table")) {
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", t("表格，可横向滚动"));
    table.before(scroll);
    scroll.append(table);
  }
  decorateSortableTables(template.content);
  // A task item with no text yet ("- [ ] ", as Enter after a task starts
  // one): the task plugin wants text after the box, and showed "[ ]".
  for (const run of template.content.querySelectorAll(
    "li:not(.task-list-item) > [data-text-from], li:not(.task-list-item) > p:only-child > [data-text-from]",
  )) {
    const item = run.closest("li");
    const own = [...run.parentNode.childNodes].filter(
      (node) =>
        node !== run &&
        !(node.nodeType === 3 && !node.data.trim()) &&
        !(node.nodeType === 1 && /^[OU]L$/.test(node.tagName)),
    );
    if (!/^\[[ xX]\]$/.test(run.textContent) || own.length) continue;
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "task-list-item-checkbox";
    box.checked = run.textContent !== "[ ]";
    if (box.checked) box.setAttribute("checked", "");
    run.replaceWith(box);
    item.classList.add("task-list-item");
    item.parentElement?.classList.add("contains-task-list");
  }
  for (const input of template.content.querySelectorAll("input")) {
    if (input.type !== "checkbox") input.remove();
    // Only the live preview's task boxes toggle their source (app.js); authored
    // HTML checkboxes, exports and hover previews stay inert.
    else if (
      interactiveTasks &&
      input.classList.contains("task-list-item-checkbox") &&
      input.closest("li.task-list-item[data-from]")
    ) {
      input.disabled = false;
      input.setAttribute("aria-label", t("切换任务完成状态"));
    } else input.disabled = true;
  }
  for (const img of template.content.querySelectorAll("img")) {
    const src = img.getAttribute("src") || "";
    if (!src) continue;
    img.decoding = "async";
    if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) {
      applyDensity(img);
      continue;
    }
    if (fileId && !/^(?:https?:|javascript:|blob:)/i.test(src)) {
      img.src = `folio-asset://${fileId}/?path=${encodeURIComponent(src)}`;
      applyDensity(img);
    } else {
      img.removeAttribute("src");
      img.alt = t("{alt}（远程图片默认禁用）", {
        alt: img.alt || t("图片"),
      });
    }
  }
  for (const a of template.content.querySelectorAll("a")) {
    a.removeAttribute("target");
    a.setAttribute("rel", "noreferrer");
  }
  decorateCodeBlocks(template.content, { fold: !expandCode });
  // Only parser-authenticated markers become editing targets. Raw note HTML
  // cannot forge a source range or inject an editor control.
  for (const element of template.content.querySelectorAll(
    "[data-edit-from],[data-edit-to],[data-edit-kind]",
  )) {
    for (const name of ["data-edit-from", "data-edit-to", "data-edit-kind"])
      element.removeAttribute(name);
  }
  const editable = new Map(
    (env.editBlocks || []).map((block) => [block.key, block]),
  );
  for (const element of template.content.querySelectorAll(
    "[data-folio-edit]",
  )) {
    const block = editable.get(element.getAttribute("data-folio-edit"));
    element.removeAttribute("data-folio-edit");
    if (!block) continue;
    const target = element.closest(".code-block") || element;
    target.dataset.editFrom = String(block.from);
    target.dataset.editTo = String(block.to);
    target.dataset.editKind = block.kind;
  }
  for (const p of template.content.querySelectorAll("p")) {
    if (
      !p.textContent.trim() &&
      p.children.length > 0 &&
      [...p.children].every((el) => el.matches("a[id], a[name]"))
    ) {
      p.classList.add("anchor-only");
    }
  }
  return { template, fragment: template.content, deferred };
}
// The note's sections, and what renderMarkdown returns.
function finishNote(
  source,
  template,
  env,
  { deferMath, progressive, mapPosition, base, deferred, blocks },
) {
  // HTML is sanitized before heading controls are created. Source mapping stays on headings/blocks.
  const fragment = template.content,
    stack = [];
  // The note's title (markTitle) stays a plain heading at the top: no fold,
  // rail or summary, and the `##` sections below it are the top level.
  const titleIndex = (env.headings || []).findIndex((h) => h.title);
  // Hold anchor-only paragraphs until the next non-anchor block decides which
  // section owns them so anchors before a shallower heading never stay inside a
  // deeper closed section or inflate its block count.
  const pendingAnchors = [];
  const flushAnchors = (beforeNode = null) => {
    if (!pendingAnchors.length) return;
    if (stack.length) stack.at(-1).body.append(...pendingAnchors);
    else if (beforeNode)
      for (const anchor of pendingAnchors)
        fragment.insertBefore(anchor, beforeNode);
    else fragment.append(...pendingAnchors);
    pendingAnchors.length = 0;
  };
  for (const node of [...fragment.childNodes]) {
    if (node.nodeType === 3 && !node.nodeValue.trim()) {
      if (stack.length && !pendingAnchors.length)
        stack.at(-1).body.append(node);
      continue;
    }
    if (node.nodeType === 1 && node.classList.contains("anchor-only")) {
      pendingAnchors.push(node);
      continue;
    }
    const level =
      node.nodeType === 1 && /^H[1-6]$/.test(node.tagName)
        ? Number(node.tagName[1])
        : 0;
    if (
      level === 1 &&
      titleIndex >= 0 &&
      !stack.length &&
      node.getAttribute("data-heading") === String(titleIndex)
    ) {
      flushAnchors(node);
      node.classList.add("note-title");
      continue;
    }
    if (level) {
      while (stack.length && stack.at(-1).level >= level) stack.pop();
      flushAnchors();
      const section = document.createElement("section");
      section.className = "note-section";
      section.dataset.foldKey = node.id;
      section.dataset.level = String(level);
      const parent = stack.at(-1)?.body || fragment;
      parent.append(section);
      section.append(node);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "fold";
      button.textContent = "▾";
      button.setAttribute(
        "aria-label",
        t("折叠 {heading}", { heading: node.textContent }),
      );
      button.setAttribute("aria-expanded", "true");
      node.prepend(button);
      const rail = document.createElement("button");
      rail.className = "section-rail";
      rail.type = "button";
      rail.setAttribute(
        "aria-label",
        t("切换章节折叠：{heading}", {
          heading: node.textContent.replace(/^▾/, ""),
        }),
      );
      rail.setAttribute("aria-expanded", "true");
      section.append(rail);
      const body = document.createElement("div");
      body.className = "section-body";
      section.append(body);
      stack.push({ level, body });
    } else {
      flushAnchors(stack.length ? null : node);
      if (stack.length) stack.at(-1).body.append(node);
    }
  }
  flushAnchors();
  for (const child of fragment.children)
    if (child.classList.contains("note-section")) markRailJoin(child);
  // Count rendered blocks bottom-up once; scrolling and hovering need no work.
  for (const section of [
    ...fragment.querySelectorAll(".note-section"),
  ].reverse()) {
    const body = section.querySelector(":scope > .section-body");
    const count = [...body.children].reduce(
      (sum, child) =>
        child.classList.contains("anchor-only")
          ? sum
          : sum +
            (child.classList.contains("note-section")
              ? Number(child.dataset.blockCount)
              : 1),
      0,
    );
    section.dataset.blockCount = String(count);
    if (
      ![...body.children].some(
        (child) => !child.classList.contains("anchor-only"),
      )
    )
      section.dataset.empty = "1";
    const summary = document.createElement("span");
    summary.className = "section-summary";
    summary.textContent = sectionSummary(count);
    summary.setAttribute("aria-hidden", "true");
    section.firstElementChild.append(summary);
  }
  if (mapPosition) {
    for (const element of template.content.querySelectorAll(
      "[data-edit-from],[data-edit-to],[data-edit-kind]",
    ))
      for (const name of ["data-edit-from", "data-edit-to", "data-edit-kind"])
        element.removeAttribute(name);
    for (const name of [
      "data-from",
      "data-to",
      "data-text-from",
      "data-text-to",
      "data-block-from",
      "data-block-to",
    ])
      for (const element of template.content.querySelectorAll(`[${name}]`))
        element.setAttribute(
          name,
          String(mapPosition(Number(element.getAttribute(name)))),
        );
    for (const heading of env.headings || [])
      heading.from = mapPosition(heading.from);
  }
  if (base) {
    for (const name of [
      "data-from",
      "data-to",
      "data-text-from",
      "data-text-to",
      "data-block-from",
      "data-block-to",
      "data-edit-from",
      "data-edit-to",
      "data-src-from",
      "data-src-to",
      "data-src-inner-from",
      "data-src-inner-to",
    ])
      for (const element of template.content.querySelectorAll(`[${name}]`))
        element.setAttribute(
          name,
          String(base + Number(element.getAttribute(name))),
        );
    for (const heading of env.headings || []) heading.from += base;
  }
  const html = template.innerHTML;
  return {
    html,
    headings: env.headings || [],
    fragment: template.content,
    // Reconcile the small source-mapped skeleton before expanding formula DOM.
    // Unchanged leaves keep their existing math, selection and decoded images.
    hydrate: deferMath
      ? createFormulaHydrator(
          deferred,
          (formula) => formulaFragment(formula.source, formula.display),
          {
            warm: prepareFormulas,
            progressive:
              progressive ??
              (source.length > 80000 || env.mathFragments.length > 200),
            ready: mathReady,
            load: loadMath,
          },
        )
      : null,
    // What the note keeps in memory once drawn, kept in the preview cache
    // (render-cache.js). Measured in the renderer (Blink's heap, strings, V8)
    // on a long note (118,000 characters, 1,300 formulas): about 12 bytes per
    // character of its HTML, and about 100 KB per drawn formula (KaTeX's
    // ~60 positioned elements, their styles and MathML), 140 MB in all.
    bytes:
      html.length * 12 + (deferMath ? env.mathFragments.length * 96 * 1024 : 0),
    formulaCount: env.mathFragments.length,
    // The top-level blocks (asked for with `blocks`) and the formulas the
    // hydrator draws from, for incremental-render.js.
    blocks,
    formulas: deferred,
  };
}
