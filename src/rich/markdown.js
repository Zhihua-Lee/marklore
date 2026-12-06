// The editor's document model: a note read into a tree of blocks with the
// same parser the reading view uses (../markdown.js), and written back.
//
// Writing back keeps every top-level block that was not touched byte for
// byte, with the text between blocks as it was. A touched block is written
// from the tree, as close to its own style as the tree remembers (list
// bullets, emphasis markers, fences, formula delimiters), escaping only
// where the text would otherwise read as markup.
import { Schema, Fragment } from "prosemirror-model";
import {
  schema as base,
  MarkdownParser,
  MarkdownSerializer,
  defaultMarkdownParser,
  defaultMarkdownSerializer,
} from "prosemirror-markdown";
import { tableNodes } from "prosemirror-tables";
import { Transform } from "prosemirror-transform";
import { createParser, lineOffsets } from "../markdown.js";
import { imgTag, percent } from "../image-layout.js";
import { useInlineWriter } from "./inline-writer.js";

// Inline HTML tags taken as formatting when they come in pairs around text.
const HTML_TAGS = new Set(
  "span mark u ins sub sup small kbd b i strong em s del font code a".split(
    " ",
  ),
);
// The style of an opening tag, only what changes how text looks.
const STYLE_KEYS = new Set([
  "color",
  "background-color",
  "background",
  "font-weight",
  "font-style",
  "text-decoration",
]);
function safeStyle(open) {
  const style = /\sstyle\s*=\s*(["'])(.*?)\1/i.exec(open)?.[2] || "";
  const color = /\scolor\s*=\s*(["'])(.*?)\1/i.exec(open)?.[2];
  const kept = style
    .split(";")
    .map((part) => part.split(":").map((x) => x.trim()))
    .filter(
      ([key, value]) =>
        key &&
        value &&
        STYLE_KEYS.has(key.toLowerCase()) &&
        !/url\s*\(|expression|[<>]/i.test(value),
    )
    .map(([key, value]) => `${key}: ${value}`);
  if (color && /^[#\w(),.\s%]+$/.test(color)) kept.push(`color: ${color}`);
  return kept.join("; ") || null;
}
// Pair the opening and closing tags among a line's tokens; a pair around
// text becomes an html mark, anything else stays raw HTML.
function pairTags(children) {
  const stack = [];
  children.forEach((child, i) => {
    if (child.type !== "html_inline") return;
    // An anchor (`<a id="x"></a>`) is one piece.
    const prev = children[i - 1];
    if (
      /^<\/a\s*>$/i.test(child.content) &&
      prev?.type === "html_inline" &&
      /^<a\s[^>]*\b(?:id|name)\s*=/i.test(prev.content)
    ) {
      prev.content += child.content;
      prev.meta = { anchor: true };
      child.type = "folio_drop";
      return;
    }
    const open = /^<([a-zA-Z][\w-]*)(?:\s[^>]*)?>$/.exec(child.content);
    if (open && !child.content.endsWith("/>")) {
      const tag = open[1].toLowerCase();
      if (HTML_TAGS.has(tag)) stack.push({ i, tag });
      else if (!/^(?:br|wbr|img|input|hr)$/.test(tag)) stack.length = 0;
      return;
    }
    const close = /^<\/([a-zA-Z][\w-]*)\s*>$/.exec(child.content);
    if (!close) return;
    const top = stack.pop();
    if (!top || top.tag !== close[1].toLowerCase() || top.i + 1 === i) {
      stack.length = 0;
      return;
    }
    const opener = children[top.i];
    const meta = { tag: top.tag, open: opener.content, close: child.content };
    opener.type = "html_mark_open";
    opener.meta = meta;
    child.type = "html_mark_close";
    child.meta = meta;
  });
}

const tables = tableNodes({
  tableGroup: "block",
  cellContent: "inline*",
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (dom) => dom.style.textAlign || null,
      setDOMAttr: (value, attrs) => {
        if (value) attrs.style = `text-align:${value}`;
      },
    },
  },
});
// A table remembers whether its columns were padded to line up.
tables.table = {
  ...tables.table,
  attrs: { ...(tables.table.attrs || {}), padded: { default: false } },
};
// The caret never stops between two cells (only before or after a table).
tables.table_row = { ...tables.table_row, allowGapCursor: false };
const nodes = base.spec.nodes;
const marks = base.spec.marks;
export const schema = new Schema({
  nodes: nodes
    .update("heading", {
      ...nodes.get("heading"),
      attrs: {
        level: { default: 1 },
        markup: { default: "#" },
        underline: { default: null },
      },
    })
    .update("horizontal_rule", {
      ...nodes.get("horizontal_rule"),
      attrs: { markup: { default: "---" } },
      toDOM: () => ["hr"],
    })
    .update("code_block", {
      ...nodes.get("code_block"),
      // lead and tail: the delimiters of a display formula open for editing
      // (`$` lines), kept out of its text so they cannot be typed over.
      attrs: {
        params: { default: "" },
        markup: { default: "```" },
        lead: { default: "" },
        tail: { default: "" },
      },
      // Its edges are where the caret leaves it: Down at its end stops after
      // it, even when nothing follows (rich/editor.js, gap cursor).
      isolating: true,
    })
    .update("bullet_list", {
      ...nodes.get("bullet_list"),
      attrs: { tight: { default: true }, bullet: { default: "-" } },
    })
    .update("ordered_list", {
      ...nodes.get("ordered_list"),
      attrs: {
        order: { default: 1 },
        tight: { default: true },
        delim: { default: "." },
      },
    })
    // An image remembers its width ("60%", or pixels as a note had it) and
    // the alignment of the line it stands alone on (image-layout.js).
    .update("image", {
      ...nodes.get("image"),
      attrs: {
        src: {},
        alt: { default: null },
        title: { default: null },
        width: { default: null },
        align: { default: null },
      },
      toDOM: ({ attrs: { src, alt, title, width } }) => [
        "img",
        { src, alt, title, ...(width ? { width } : {}) },
      ],
    })
    .append(tables)
    .append({
      // Blocks side by side (`<div class="columns">`): each column holds
      // Markdown blocks and its share of the width.
      columns: {
        group: "block",
        content: "column+",
        isolating: true,
        toDOM: () => ["div", { class: "columns" }, 0],
      },
      column: {
        content: "block+",
        isolating: true,
        attrs: { width: { default: null } },
        toDOM: (node) => [
          "div",
          {
            class: "column",
            ...(node.attrs.width === null
              ? {}
              : { style: `--share: ${node.attrs.width}` }),
          },
          0,
        ],
      },
      // A soft line break inside a paragraph: shown as a space, written as
      // the line break it was.
      // A task item's box, "[ ]" or "[x]" in the source.
      task_box: {
        inline: true,
        group: "inline",
        atom: true,
        attrs: { checked: { default: false } },
        toDOM: (node) => [
          "input",
          {
            type: "checkbox",
            class: "task-list-item-checkbox",
            ...(node.attrs.checked ? { checked: "" } : {}),
          },
        ],
      },
      soft_break: {
        inline: true,
        group: "inline",
        selectable: false,
        toDOM: () => ["span", { class: "soft-break" }, " "],
      },
      math_inline: {
        group: "inline",
        inline: true,
        atom: true,
        attrs: { tex: {}, raw: {} },
        toDOM: () => ["span", { class: "formula" }],
      },
      math_display: {
        group: "block",
        atom: true,
        attrs: { tex: {}, raw: {} },
        toDOM: () => ["div", { class: "math-block" }],
      },
      // A `<details>` fold: its summary line, then Markdown blocks.
      details: {
        group: "block",
        content: "details_summary block*",
        defining: true,
        attrs: {
          head: { default: "<details>\n<summary>" },
          tail: { default: "</summary>" },
          close: { default: "</details>" },
          open: { default: false },
        },
        toDOM: () => ["div", { class: "rich-details" }, 0],
      },
      details_summary: {
        content: "inline*",
        defining: true,
        toDOM: () => ["div", { class: "rich-summary" }, 0],
      },
      // Markdown the editor shows but does not take apart (HTML, footnote
      // definitions, link references, diagrams): written back as it was.
      raw_block: {
        group: "block",
        atom: true,
        attrs: { source: {}, kind: { default: "raw" } },
        toDOM: () => ["div", { class: "raw-block" }],
      },
      raw_inline: {
        group: "inline",
        inline: true,
        atom: true,
        attrs: { source: {}, kind: { default: "html" } },
        toDOM: () => ["span", { class: "raw-inline" }],
      },
    }),
  marks: marks
    .update("em", { ...marks.get("em"), attrs: { markup: { default: "*" } } })
    // Bold ranks first: italic inside bold is written `***a* b**`, not
    // `***a*** **b**`.
    .remove("strong")
    .addBefore("em", "strong", {
      ...marks.get("strong"),
      attrs: { markup: { default: "**" } },
    })
    .update("link", {
      ...marks.get("link"),
      attrs: {
        href: {},
        title: { default: null },
        markup: { default: "" },
      },
    })
    .update("code", {
      ...marks.get("code"),
      attrs: { markup: { default: "`" } },
    })
    .append({
      strike: {
        attrs: { markup: { default: "~~" } },
        parseDOM: [{ tag: "s" }, { tag: "del" }],
        toDOM: () => ["s", 0],
      },
      // Text inside a pair of inline HTML tags (`<span style="color: …">`,
      // `<mark>`, `<u>`, `<sub>`...): shown as the reading view shows it,
      // written back with its tags exactly as they were.
      html: {
        attrs: { tag: {}, open: {}, close: {} },
        excludes: "",
        toDOM: (mark) => [
          HTML_TAGS.has(mark.attrs.tag) ? mark.attrs.tag : "span",
          { style: safeStyle(mark.attrs.open), class: "rich-html" },
          0,
        ],
      },
      // The text of a formula open for editing (math.js).
      math_src: {
        inclusive: true,
        excludes: "_",
        toDOM: () => ["span", { class: "math-src" }, 0],
      },
    }),
});
const S = schema.nodes;

// --- Reading -------------------------------------------------------------

const md = createParser();
// Addresses as written (the reading view percent-encodes them).
md.normalizeLink = (url) => url;
md.normalizeLinkText = (url) => url;
// Pipes inside formulas in table rows are swapped for a private character
// while parsing (markdown.js); formulas get their own pipes back.
function restorePipes(tokens, marker) {
  if (!marker) return;
  for (const tok of tokens) {
    if (tok.content && tok.content.includes(marker))
      tok.content = tok.content.split(marker).join("|");
    if (tok.children) restorePipes(tok.children, marker);
  }
}
// Footnote definitions are written where they stand (raw blocks); the
// list markdown-it gathers at the end of a parse is not part of a block.
// `<details>` with its `<summary>` line, Markdown inside, then `</details>`
// (each tag line an HTML block of its own): a fold the editor takes apart.
// Its tags are kept as written (head, tail, close).
const DETAILS_OPEN =
  /^(<details(?:\s[^>]*)?>[ \t]*\n?[ \t]*<summary(?:\s[^>]*)?>)([^\n]*?)(<\/summary>[ \t]*)$/i;
const DETAILS_CLOSE = /^<\/details>[ \t]*$/i;
function foldDetails(tokens, env) {
  const stack = [];
  const pairs = [];
  tokens.forEach((tok, i) => {
    if (tok.type !== "html_block") return;
    const text = tok.content.replace(/\n$/, "");
    const open = DETAILS_OPEN.exec(text);
    if (open) stack.push({ i, level: tok.level, open });
    else if (DETAILS_CLOSE.test(text) && stack.at(-1)?.level === tok.level)
      pairs.push({ ...stack.pop(), j: i, close: text });
  });
  if (!pairs.length) return tokens;
  const Token = tokens[0].constructor;
  const make = (type, nesting, level, extra = {}) =>
    Object.assign(new Token(type, "", nesting), { level, block: true }, extra);
  // From the last opening on: earlier openings keep their places; a pair
  // around a replaced one has its end moved by the tokens added (3).
  pairs.sort((a, b) => b.i - a.i);
  let out = tokens;
  for (const [n, { i, j, level, open, close }] of pairs.entries()) {
    for (const outer of pairs.slice(n + 1)) if (outer.j > i) outer.j += 3;
    const head = out[i];
    const inline = md.parseInline(open[2], env)[0];
    inline.level = level + 2;
    for (let k = i + 1; k < j; k++) out[k].level += 1;
    out = [
      ...out.slice(0, i),
      make("details_open", 1, level, {
        map: [head.map[0], out[j].map[1]],
        meta: {
          head: open[1],
          tail: open[3],
          close,
          open: /<details\s[^>]*\bopen\b/i.test(open[1]),
        },
      }),
      make("details_summary_open", 1, level + 1),
      inline,
      make("details_summary_close", -1, level + 1),
      ...out.slice(i + 1, j),
      make("details_close", -1, level),
      ...out.slice(j + 1),
    ];
  }
  return out;
}

const tokenizer = {
  parse(src, env) {
    const tokens = foldDetails(md.parse(src, env), env);
    restorePipes(tokens, env.mathPipe);
    // Escaped characters ("\*") stay separate tokens for the reading view's
    // source positions; here they are text like any other.
    for (const tok of tokens)
      for (const child of tok.children || [])
        if (child.type === "text_special" || child.type === "folio_escape")
          child.type = "text";
    const tail = tokens.findIndex((t) => t.type === "footnote_block_open");
    const kept = tail >= 0 ? tokens.slice(0, tail) : tokens;
    // A display formula's own source, to write it back as it was.
    const lines = src.split("\n");
    kept.forEach((tok, at) => {
      // A task item with no text yet ("- [ ] ", as Enter after a task
      // starts one): the task plugin wants text after the box.
      const only = tok.children?.length === 1 ? tok.children[0] : null;
      if (
        only?.type === "text" &&
        /^\[[ xX]\]$/.test(only.content) &&
        kept[at - 1]?.type === "paragraph_open" &&
        kept[at - 2]?.type === "list_item_open"
      ) {
        const space = new only.constructor("text", "", 0);
        space.content = " ";
        only.type = "task_box";
        only.meta = { checked: only.content !== "[ ]" };
        tok.children.push(space);
      }
    });
    for (const tok of kept) {
      if (tok.type === "folio_math_block")
        tok.meta = { raw: displayRaw(tok, lines) };
      else if (tok.type === "table_open")
        tok.meta = { padded: /-{4,}/.test(lines[tok.map[0] + 1] || "") };
      else if (tok.type === "heading_open" && /[=-]/.test(tok.markup))
        tok.meta = { underline: (lines[tok.map[1] - 1] || "").trim() };
      if (tok.children) {
        pairTags(tok.children);
        tok.children = tok.children.filter((c) => c.type !== "folio_drop");
      }
      // The task plugin turns "[ ]" into an HTML checkbox: a box of our own.
      for (const child of tok.children || [])
        if (
          child.type === "html_inline" &&
          /task-list-item-checkbox/.test(child.content)
        ) {
          child.type = "task_box";
          child.meta = { checked: /checked/.test(child.content) };
        }
    }
    return kept;
  },
};
function displayRaw(tok, lines) {
  const first = lines[tok.map[0]] || "";
  if (/^\\begin\{/.test(tok.content)) return tok.content;
  // "\\[" (escaped, as copied from some pages) is read with its escapes
  // undone: only a top-level block keeps its exact lines.
  if (/^\s*\\\\\[/.test(first))
    return tok.level === 0
      ? lines.slice(tok.map[0], tok.map[1]).join("\n")
      : "$$" + tok.content + "$$";
  if (/^[\s>*+\-\d.)]*\\\[/.test(first)) return "\\[" + tok.content + "\\]";
  return "$$" + tok.content + "$$";
}
// Whether a list is tight: markdown-it hides the paragraphs directly in its
// items. The first of them tells, not the item's first block, which can be
// a formula or a code block; a list with no such paragraph is loose.
const tight = (tokens, i) => {
  const level = tokens[i].level;
  while (++i < tokens.length) {
    const tok = tokens[i];
    if (tok.level <= level) break;
    if (tok.type === "paragraph_open" && tok.level === level + 2)
      return Boolean(tok.hidden);
  }
  return false;
};
const alignOf = (tok) => ({
  align: /text-align:\s*(\w+)/.exec(tok.attrGet("style") || "")?.[1] || null,
});
const MATH_CLOSE = { $: "$", $$: "$$", "\\(": "\\)" };
const parser = new MarkdownParser(schema, tokenizer, {
  ...defaultMarkdownParser.tokens,
  heading: {
    block: "heading",
    getAttrs: (tok) => ({
      level: +tok.tag.slice(1),
      markup: tok.markup,
      underline: tok.meta?.underline ?? null,
    }),
  },
  fence: {
    block: "code_block",
    noCloseToken: true,
    getAttrs: (tok) => ({ params: tok.info || "", markup: tok.markup }),
  },
  code_block: {
    block: "code_block",
    noCloseToken: true,
    getAttrs: () => ({ markup: "```" }),
  },
  bullet_list: {
    block: "bullet_list",
    getAttrs: (tok, tokens, i) => ({
      tight: tight(tokens, i),
      bullet: tok.markup,
    }),
  },
  ordered_list: {
    block: "ordered_list",
    getAttrs: (tok, tokens, i) => ({
      order: +tok.attrGet("start") || 1,
      tight: tight(tokens, i),
      delim: tok.markup || ".",
    }),
  },
  em: { mark: "em", getAttrs: (tok) => ({ markup: tok.markup }) },
  strong: { mark: "strong", getAttrs: (tok) => ({ markup: tok.markup }) },
  s: { mark: "strike", getAttrs: (tok) => ({ markup: tok.markup }) },
  link: {
    mark: "link",
    getAttrs: (tok) => ({
      href: tok.attrGet("href"),
      title: tok.attrGet("title") || null,
      markup:
        tok.markup === "linkify" || tok.info === "auto"
          ? tok.markup || "autolink"
          : "",
    }),
  },
  softbreak: { node: "soft_break" },
  hr: { node: "horizontal_rule", getAttrs: (tok) => ({ markup: tok.markup }) },
  task_box: {
    node: "task_box",
    getAttrs: (tok) => ({ checked: !!tok.meta?.checked }),
  },
  table: {
    block: "table",
    getAttrs: (tok) => ({ padded: !!tok.meta?.padded }),
  },
  code_inline: {
    mark: "code",
    noCloseToken: true,
    getAttrs: (tok) => ({ markup: tok.markup }),
  },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: "table_row" },
  th: { block: "table_header", getAttrs: alignOf },
  td: { block: "table_cell", getAttrs: alignOf },
  folio_math: {
    node: "math_inline",
    getAttrs: (tok) => ({
      tex: tok.content,
      raw: tok.markup + tok.content + MATH_CLOSE[tok.markup],
    }),
  },
  folio_math_block: {
    node: "math_display",
    getAttrs: (tok) => ({ tex: tok.content, raw: tok.meta?.raw ?? null }),
  },
  image: {
    node: "image",
    getAttrs: (tok) => ({
      src: tok.attrGet("src"),
      title: tok.attrGet("title") || null,
      alt: tok.children[0]?.content || null,
      width: tok.attrGet("width") || null,
      align: /^html:(\w+)/.exec(tok.info || "")?.[1] ?? null,
    }),
  },
  columns: { block: "columns" },
  column: {
    block: "column",
    getAttrs: (tok) => ({ width: tok.meta?.width ?? null }),
  },
  html_mark: { mark: "html", getAttrs: (tok) => tok.meta },
  details: { block: "details", getAttrs: (tok) => tok.meta },
  details_summary: { block: "details_summary" },
  html_inline: {
    node: "raw_inline",
    getAttrs: (tok) => ({
      source: tok.content,
      kind: tok.meta?.anchor ? "anchor" : "html",
    }),
  },
  html_block: {
    node: "raw_block",
    getAttrs: (tok) => ({
      source: tok.content.replace(/\n$/, ""),
      kind: "html",
    }),
  },
  footnote_ref: {
    node: "raw_inline",
    getAttrs: (tok) => ({ source: `[^${tok.meta.label}]`, kind: "footnote" }),
  },
});

// The note cut into top-level blocks, each with its exact text. Text that
// belongs to no block (footnote definitions, link references) becomes a raw
// block of its own, so nothing is ever left out of the editor.
export function load(src) {
  const env = {};
  const tokens = tokenizer.parse(src, env);
  const starts = lineOffsets(src);
  const at = (line) => (line < starts.length ? starts[line] : src.length);
  const spans = [];
  // Front matter at the very top stays as it is.
  const front = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(src);
  if (front) {
    let to = front[0].length;
    while (to > 0 && src[to - 1] === "\n") to--;
    spans.push({ from: 0, to, raw: true, kind: "frontmatter" });
  }
  for (const tok of tokens) {
    if (tok.level !== 0 || !tok.map || tok.nesting === -1) continue;
    const from = at(tok.map[0]);
    let to = at(tok.map[1]);
    while (to > from && src[to - 1] === "\n") to--;
    if (spans.length && from < spans.at(-1).to) continue;
    if (front && from < front[0].length) continue;
    const raw =
      tok.type === "html_block" ||
      (tok.type === "fence" && /^mermaid\b/i.test(tok.info.trim()));
    spans.push({
      from,
      to,
      raw,
      kind: tok.type === "fence" ? "diagram" : "html",
    });
  }
  // Fill what lies between blocks: blank lines stay gaps, anything else is a
  // raw block.
  const filled = [];
  let pos = 0;
  // Runs of non-blank lines between from and to.
  const gapText = (from, to) => {
    let run = null;
    for (let p = from; p < to;) {
      let end = src.indexOf("\n", p);
      if (end < 0 || end > to) end = to;
      if (src.slice(p, end).trim()) {
        if (run) run.to = end;
        else run = { from: p, to: end, raw: true, kind: "text" };
      } else if (run) {
        filled.push(run);
        run = null;
      }
      p = end + 1;
    }
    if (run) filled.push(run);
  };
  for (const s of spans) {
    if (s.from > pos) gapText(pos, s.from);
    filled.push(s);
    pos = s.to;
  }
  if (pos < src.length) gapText(pos, src.length);
  filled.sort((a, b) => a.from - b.from);

  const blocks = [];
  const docNodes = [];
  filled.forEach((b, i) => {
    const text = src.slice(b.from, b.to);
    const next = filled[i + 1]?.from ?? src.length;
    const gap = src.slice(b.to, next);
    let made;
    if (b.raw) made = [S.raw_block.create({ source: text, kind: b.kind })];
    else {
      try {
        made = parser.parse(text, { ...env }).content.content;
      } catch {
        made = [S.raw_block.create({ source: text, kind: "text" })];
      }
      if (!made.length)
        made = [S.raw_block.create({ source: text, kind: "text" })];
    }
    made.forEach((node, k) => {
      docNodes.push(node);
      blocks.push({
        node,
        // Only a block that read as one node can stand for its text.
        text: made.length === 1 ? text : null,
        from: b.from,
        gap: k < made.length - 1 ? "\n\n" : gap,
      });
    });
  });
  // A blank note (a new one) is one empty paragraph standing for nothing,
  // its blank lines kept after it.
  if (!docNodes.length) {
    const node = S.paragraph.create();
    docNodes.push(node);
    blocks.push({ node, text: "", from: 0, gap: src });
    filled.push({ from: 0 });
  } else if (
    docNodes.length === 1 &&
    filled[0].kind === "frontmatter" &&
    blocks[0].gap
  ) {
    // Nothing but properties (a new note made with them): an empty
    // paragraph after them, standing for nothing, to write in.
    const node = S.paragraph.create();
    docNodes.push(node);
    blocks.push({ node, text: "", from: src.length, gap: "" });
  }
  let at0 = 0;
  for (const b of blocks) {
    b.pos = at0;
    at0 += b.node.nodeSize;
  }
  return {
    doc: S.doc.create(null, docNodes),
    blocks,
    lead: src.slice(0, filled[0]?.from ?? src.length),
    env,
  };
}

// --- Writing -------------------------------------------------------------

let escaping = true;
let inCell = false;
// Marks are written nested where their runs cross (inline-writer.js).
const serializer = useInlineWriter(
  new MarkdownSerializer(
    {
      ...defaultMarkdownSerializer.nodes,
      text(state, node) {
        // In a table cell a pipe would end the cell.
        const escape = escaping && !state.inAutolink;
        if (!inCell) return state.text(node.text, escape);
        const text = escape ? state.esc(node.text) : node.text;
        state.text(escapePipes(text), false);
      },
      soft_break(state) {
        state.write("\n");
      },
      horizontal_rule(state, node) {
        state.write(node.attrs.markup || "---");
        state.closeBlock(node);
      },
      details(state, node) {
        const summary = node.firstChild;
        state.write(node.attrs.head);
        state.renderInline(summary);
        state.write(node.attrs.tail);
        state.closeBlock(summary);
        for (let i = 1; i < node.childCount; i++)
          state.render(node.child(i), node, i);
        state.write(node.attrs.close);
        state.closeBlock(node);
      },
      task_box(state, node) {
        state.write(node.attrs.checked ? "[x]" : "[ ]");
      },
      heading(state, node) {
        if (node.attrs.markup === "=" || node.attrs.markup === "-") {
          state.renderInline(node);
          state.ensureNewLine();
          state.write(node.attrs.underline || node.attrs.markup.repeat(3));
          state.closeBlock(node);
          return;
        }
        state.write(state.repeat("#", node.attrs.level) + " ");
        state.renderInline(node, false);
        state.closeBlock(node);
      },
      code_block(state, node) {
        if (
          node.attrs.params === "$$" ||
          node.attrs.params.startsWith("\u0000raw:")
        ) {
          // A display formula or raw block open for editing (math.js): its
          // text is its source, between its delimiters.
          state.text(
            node.attrs.lead + node.textContent + node.attrs.tail,
            false,
          );
          state.closeBlock(node);
          return;
        }
        // A fence longer than any run of its character starting a line of
        // the code, which would otherwise close it.
        let fence = node.attrs.markup || "```";
        const runs = new RegExp("^ {0,3}(\\" + fence[0] + "{3,})", "gm");
        for (const m of node.textContent.matchAll(runs))
          if (m[1].length >= fence.length)
            fence = fence[0].repeat(m[1].length + 1);
        state.write(fence + (node.attrs.params || "") + "\n");
        state.text(node.textContent, false);
        state.ensureNewLine();
        state.write(fence);
        state.closeBlock(node);
      },
      bullet_list(state, node) {
        state.renderList(node, "  ", () => (node.attrs.bullet || "-") + " ");
      },
      ordered_list(state, node) {
        const start = node.attrs.order || 1;
        const width = String(start + node.childCount - 1).length;
        const space = state.repeat(" ", width + 2);
        state.renderList(node, space, (i) => {
          const n = String(start + i);
          return (
            state.repeat(" ", width - n.length) +
            n +
            (node.attrs.delim || ".") +
            " "
          );
        });
      },
      math_inline(state, node) {
        state.write(node.attrs.raw ?? "$" + node.attrs.tex + "$");
      },
      math_display(state, node) {
        state.text(node.attrs.raw ?? "$$\n" + node.attrs.tex + "\n$$", false);
        state.closeBlock(node);
      },
      raw_block(state, node) {
        state.text(node.attrs.source, false);
        state.closeBlock(node);
      },
      raw_inline(state, node) {
        state.write(node.attrs.source);
      },
      // A line of images aligned to a side: wrapped in `<p align>`.
      paragraph(state, node) {
        const align = lineAlign(node);
        if (align) state.write(`<p align="${align}">`);
        state.renderInline(node);
        if (align) state.write("</p>");
        state.closeBlock(node);
      },
      columns(state, node) {
        state.write('<div class="columns">');
        state.ensureNewLine();
        node.forEach((column) => {
          const width = column.attrs.width;
          state.write(
            '<div class="column"' +
              (width === null ? "" : ` data-width="${percent(width)}"`) +
              ">",
          );
          // Blank lines around the Markdown in a column, which other viewers
          // need to read it as Markdown.
          state.closeBlock(column);
          state.renderContent(column);
          state.write("</div>");
          state.ensureNewLine();
        });
        state.write("</div>");
        state.closeBlock(node);
      },
      image(state, node) {
        // Resized or aligned: an `<img>` tag (image-layout.js).
        if (node.attrs.width || node.attrs.align) {
          state.write(imgTag(node.attrs));
          return;
        }
        state.write(
          "![" +
            state.esc(node.attrs.alt || "") +
            "](" +
            address(node.attrs.src) +
            titleOf(node.attrs.title) +
            ")",
        );
      },
      table(state, node) {
        const rows = [];
        node.forEach((row) => {
          const cells = [];
          row.forEach((cell) => cells.push(cellText(cell)));
          rows.push(cells);
        });
        const aligns = [];
        node.firstChild.forEach((cell) => aligns.push(cell.attrs.align));
        // Padded tables keep their columns lined up (wide characters count
        // twice, as in the editors that pad them).
        const widths = aligns.map((_, c) =>
          node.attrs.padded
            ? Math.max(3, ...rows.map((r) => textWidth(r[c] || "")))
            : 3,
        );
        const pad = (text, c) => {
          if (!node.attrs.padded) return text || " ";
          const room = widths[c] - textWidth(text);
          if (aligns[c] === "right") return " ".repeat(room) + text;
          if (aligns[c] === "center")
            return (
              " ".repeat(Math.floor(room / 2)) +
              text +
              " ".repeat(Math.ceil(room / 2))
            );
          return text + " ".repeat(room);
        };
        const line = (cells) =>
          "| " +
          aligns.map((_, c) => pad(cells[c] || "", c)).join(" | ") +
          " |";
        const rule = aligns.map((a, c) => {
          const w = widths[c];
          if (a === "center") return ":" + "-".repeat(w - 2) + ":";
          if (a === "right") return "-".repeat(w - 1) + ":";
          if (a === "left") return ":" + "-".repeat(w - 1);
          return "-".repeat(w);
        });
        const lines = [line(rows[0]), "| " + rule.join(" | ") + " |"];
        for (const r of rows.slice(1)) lines.push(line(r));
        lines.forEach((l, i) => {
          state.write(l);
          if (i < lines.length - 1) state.ensureNewLine();
        });
        state.closeBlock(node);
      },
    },
    {
      ...defaultMarkdownSerializer.marks,
      em: {
        open: (_s, mark) => mark.attrs.markup || "*",
        close: (_s, mark) => mark.attrs.markup || "*",
        mixable: true,
        expelEnclosingWhitespace: true,
      },
      strong: {
        open: (_s, mark) => mark.attrs.markup || "**",
        close: (_s, mark) => mark.attrs.markup || "**",
        mixable: true,
        expelEnclosingWhitespace: true,
      },
      strike: {
        open: (_s, mark) => mark.attrs.markup || "~~",
        close: (_s, mark) => mark.attrs.markup || "~~",
        mixable: true,
        expelEnclosingWhitespace: true,
      },
      link: {
        open(state, mark, parent, index) {
          const bare =
            mark.attrs.markup === "linkify" && plainLink(mark, parent, index);
          state.inAutolink = bare ? "bare" : undefined;
          if (bare) return "";
          return defaultMarkdownSerializer.marks.link.open(
            state,
            mark,
            parent,
            index,
          );
        },
        close(state, mark, parent, index) {
          if (state.inAutolink === "bare") {
            state.inAutolink = undefined;
            return "";
          }
          if (state.inAutolink)
            return defaultMarkdownSerializer.marks.link.close(
              state,
              mark,
              parent,
              index,
            );
          return (
            "](" + address(mark.attrs.href) + titleOf(mark.attrs.title) + ")"
          );
        },
        mixable: true,
      },
      math_src: { open: "", close: "", escape: false },
      html: {
        open: (_s, mark) => mark.attrs.open,
        close: (_s, mark) => mark.attrs.close,
        mixable: true,
      },
      code: {
        open: (_s, mark, parent, index) =>
          codeFence(mark, parent.child(index), 1),
        close: (_s, mark, parent, index) =>
          codeFence(mark, parent.child(index - 1), -1),
        escape: false,
      },
    },
    // Also what would read as HTML or as an entity.
    { escapeExtraCharacters: /[$<]|&(?=#?\w+;)/g },
  ),
);
// A paragraph of images only (white space between them): its images, else
// null. One image is a line of its own; several with widths, a row.
export function imageLine(node) {
  if (node.type !== S.paragraph || !node.childCount) return null;
  const images = [];
  let only = true;
  node.forEach((child) => {
    if (child.type === S.image) images.push(child);
    else if (
      child.type !== S.soft_break &&
      !(child.isText && !child.text.trim())
    )
      only = false;
  });
  return only && images.length ? images : null;
}
// The side such a line is aligned to (all its images agree), else null.
function lineAlign(node) {
  const images = imageLine(node);
  const align = images?.[0].attrs.align;
  return align && images.every((image) => image.attrs.align === align)
    ? align
    : null;
}
// A link's or image's address as Markdown takes it: between angle brackets
// when it holds a space (it would otherwise end at the space).
const address = (url) =>
  url === "" || /[\s<>]/.test(url)
    ? "<" + url.replace(/\n/g, " ").replace(/[<>\\]/g, "\\$&") + ">"
    : url.replace(/[()]/g, "\\$&");
const titleOf = (title) =>
  title ? ' "' + title.replace(/"/g, '\\"') + '"' : "";
// A pipe would end a table cell: escaped unless it already is.
const escapePipes = (text) =>
  text.replace(/(\\*)\|/g, (m, slashes) =>
    slashes.length % 2 ? m : slashes + "\\|",
  );
// Inline code keeps its own backticks when they still fit around the text;
// text starting or ending with a backtick gets a space inside them.
function codeFence(mark, node, side) {
  const text = node.isText ? node.text : "";
  let longest = 0;
  for (const m of text.matchAll(/`+/g))
    longest = Math.max(longest, m[0].length);
  let ticks = mark.attrs.markup || "`";
  for (const m of text.matchAll(/`+/g))
    if (m[0].length === ticks.length) ticks = "`".repeat(longest + 1);
  const space = /^`|`$/.test(text) || /^ .* $/.test(text) ? " " : "";
  return side > 0 ? ticks + space : space + ticks;
}
function textWidth(text) {
  let w = 0;
  for (const ch of text)
    w +=
      /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u.test(
        ch,
      )
        ? 2
        : 1;
  return w;
}
function plainLink(mark, parent, index) {
  const content = parent.child(index);
  return content.isText && content.text === mark.attrs.href;
}
function cellText(cell) {
  const outer = inCell;
  inCell = true;
  try {
    // Inline code is written as it is, so its pipes are escaped here.
    const nodes = [];
    cell.content.forEach((node) =>
      nodes.push(
        node.isText &&
          node.text.includes("|") &&
          node.marks.some((mark) => mark.type === schema.marks.code)
          ? node.withText(escapePipes(node.text))
          : node,
      ),
    );
    return serializeNodes([S.paragraph.create(null, nodes)]).replace(
      /\n/g,
      " ",
    );
  } finally {
    inCell = outer;
  }
}
function serializeNodes(list) {
  return serializer.serialize(S.doc.create(null, list)).replace(/\n+$/, "");
}

// One touched block as Markdown: unescaped when that reads back as the same
// block, escaped otherwise.
export function writeBlock(node, env = {}) {
  return written(node, env).text;
}
// Where bold, italic or strike delimiters would not open or close (next to
// other delimiters, or to CJK punctuation: `中文**加粗***，接着*`), a run of
// them is written as HTML tags instead (`<em>，接着</em>`), as Read mode's
// format bar writes it: one run if that is enough (first those the block
// did not have `before`), else all. The block then reads back with those
// tags (`as`).
function written(node, env, before = null) {
  const text = checked(node, env);
  if (text !== null) return { text, as: node };
  const had = new Set(before ? emphasisRuns(before).map((r) => r.key) : []);
  const runs = emphasisRuns(node).sort(
    (a, b) => had.has(a.key) - had.has(b.key),
  );
  // A few at most: a block that reads back otherwise for another reason
  // costs little more to write.
  for (const run of runs.slice(0, 6)) {
    const as = withTags(node, [run]);
    const one = checked(as, env);
    if (one !== null) return { text: one, as };
  }
  if (runs.length > 1) {
    const as = withTags(node, runs);
    const all = checked(as, env);
    if (all !== null) return { text: all, as };
  }
  return { text: serializeNodes([node]), as: node };
}
// The block written unescaped, else escaped, when that reads back as it
// is; else null.
function checked(node, env) {
  escaping = false;
  let text;
  try {
    text = serializeNodes([node]);
  } finally {
    escaping = true;
  }
  if (readsAs(text, node, env)) return text;
  text = serializeNodes([node]);
  return readsAs(text, node, env) ? text : null;
}
const TAGS = { strong: "strong", em: "em", strike: "s" };
// The runs of bold, italic and strike in a block: { from, to, mark } in a
// document holding only the block.
function emphasisRuns(node) {
  const runs = [];
  const doc = S.doc.create(null, node);
  doc.descendants((block, pos) => {
    if (!block.inlineContent) return true;
    let open = [];
    block.forEach((child, offset) => {
      const at = pos + 1 + offset;
      open = open.filter((run) => run.mark.isInSet(child.marks));
      for (const mark of child.marks) {
        if (!TAGS[mark.type.name]) continue;
        const run = open.find((r) => r.mark.eq(mark));
        if (run) run.to = at + child.nodeSize;
        else {
          const made = { from: at, to: at + child.nodeSize, mark };
          open.push(made);
          runs.push(made);
        }
      }
    });
    return false;
  });
  // What a run is known by in another writing of the block.
  for (const run of runs)
    run.key = run.mark.type.name + ":" + doc.textBetween(run.from, run.to);
  return runs;
}
// The block with those runs as HTML tags.
function withTags(node, runs) {
  const tr = new Transform(S.doc.create(null, node));
  for (const { from, to, mark } of runs) {
    const tag = TAGS[mark.type.name];
    tr.removeMark(from, to, mark);
    tr.addMark(
      from,
      to,
      schema.marks.html.create({ tag, open: `<${tag}>`, close: `</${tag}>` }),
    );
  }
  return tr.doc.firstChild;
}

// Where each block read from the note now starts in the editor's document
// (null once removed), kept up to date with every change (editor.js), so a
// touched block is still known by the text it came from.
export function mapBlocks(loaded, mapping) {
  for (const b of loaded.blocks) {
    if (b.pos === null) continue;
    const r = mapping.mapResult(b.pos, 1);
    b.pos = r.deletedAfter && r.deletedBefore ? null : r.pos;
  }
}

// A touched block keeps its own text except where it was changed: the
// change between the block as first read and now, both written from the
// tree, is carried over onto the source text where the two line up.
// First as typed (unescaped): a `\*` elsewhere in the block does not make
// what was typed escaped too; escaped only where typed text would otherwise
// read as formatting it is not.
function merge(origin, node, env) {
  origin.plain ??= unescaped(origin.node);
  for (const plain of splices(origin.text, origin.plain, unescaped(node)))
    if (readsAs(plain, node, env)) return plain;
  const { text: after, as } = written(node, env, origin.node);
  for (const merged of splices(
    origin.text,
    writeBlock(origin.node, env),
    after,
  ))
    if (readsAs(merged, as, env)) return merged;
  return after;
}
function readsAs(text, node, env) {
  try {
    const back = parser.parse(text, { ...env }).content;
    return (
      back.childCount === 1 &&
      (back.firstChild.eq(node) ||
        spacesBare(back.firstChild).eq(spacesBare(node)))
    );
  } catch {
    return false;
  }
}
// The block with no bold, italic or strike on its spaces: spaces at the
// edge of a run are written outside its markers (inline-writer.js), so
// they read back without it, which looks the same.
function spacesBare(node) {
  const doc = S.doc.create(null, node);
  const tr = new Transform(doc);
  doc.descendants((child, pos) => {
    if (!child.isText) return;
    for (const m of child.text.matchAll(/\s+/g))
      for (const type of [
        schema.marks.strong,
        schema.marks.em,
        schema.marks.strike,
      ])
        tr.removeMark(pos + m.index, pos + m.index + m[0].length, type);
  });
  return tr.doc.firstChild;
}
// The source with the change from `before` to `after` (two writings of the
// block) carried over where they line up: the ways it can be done (none
// where they do not line up). Text put in where the source has more than
// the writing (a wide list marker, an escape, an entity) goes on either
// side of that: both are given, for the caller to take the one that reads
// as the block.
function splices(source, before, after) {
  if (before === after) return [source];
  if (before === source) return [after];
  let p = 0;
  const max = Math.min(before.length, after.length);
  while (p < max && before[p] === after[p]) p++;
  let s = 0;
  while (
    s < max - p &&
    before[before.length - 1 - s] === after[after.length - 1 - s]
  )
    s++;
  const put = after.slice(p, after.length - s);
  // Only text put at the very end or the very start: there the source needs
  // no lining up (its last words may be written another way, as a link by
  // reference is).
  const edge =
    before.length - s !== p
      ? []
      : p === before.length
        ? [source + put]
        : p === 0
          ? [put + source]
          : [];
  const runs = alignment(before, source);
  if (!runs) return edge;
  const from = mapOffset(runs, p, true);
  const to = mapOffset(runs, before.length - s, false);
  if (from === null || to === null) return edge;
  const at = (a, b) => source.slice(0, a) + put + source.slice(b);
  if (from <= to) return [at(from, to)];
  // Only text put in, at a gap: after it, or before it.
  return before.length - s === p ? [at(from, from), at(to, to)] : [];
}
const splice = (source, before, after) =>
  splices(source, before, after)[0] ?? null;
// Runs of equal text between a and b ([aFrom, aTo, bFrom]), by Myers' diff;
// null when they differ too much to line up.
function alignment(a, b, limit = 1500) {
  const n = a.length;
  const m = b.length;
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= limit && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  // Walk back to collect the diagonal runs.
  const runs = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d];
    const k = x - y;
    const down =
      k === -d || (k !== d && prev[offset + k - 1] < prev[offset + k + 1]);
    const pk = down ? k + 1 : k - 1;
    const px = prev[offset + pk];
    const py = px - pk;
    const sx = down ? px : px + 1;
    const sy = down ? py + 1 : py;
    if (x > sx) runs.push([sx, x, sy]);
    x = px;
    y = py;
  }
  if (x > 0) runs.push([0, x, 0]);
  return runs.reverse();
}
// An offset in a, in b: only where a run of equal text holds it.
function mapOffset(runs, i, start) {
  for (const [aFrom, aTo, bFrom] of runs)
    if (start ? aFrom <= i && i < aTo : aFrom < i && i <= aTo)
      return bFrom + (i - aFrom);
  for (const [aFrom, aTo, bFrom] of runs)
    if (aFrom <= i && i <= aTo) return bFrom + (i - aFrom);
  return null;
}

// The note as Markdown, and where each top-level block starts in it.
export function write(doc, loaded) {
  let out = loaded.lead;
  let next = 0;
  const starts = [];
  const kept = [];
  // The note ends as it did (a new note with one line break); a block that
  // was last and no longer is gets a blank line after it.
  const endGap = () => (loaded.blocks.length ? loaded.blocks.at(-1).gap : "\n");
  // What follows a block: its own gap when it held a blank line; one
  // without (a list right under its paragraph) only while both blocks are
  // the ones that stood there and still of their kinds, since other blocks
  // so close would read as one.
  const gapAfter = (b, last, tight) =>
    last
      ? endGap()
      : b === loaded.blocks.at(-1) || !b.gap
        ? "\n\n"
        : /\n[ \t]*\n/.test(b.gap) || tight
          ? b.gap
          : "\n\n";
  const written = [];
  doc.forEach((node, pos, i) => {
    // An untouched block is the same node (or an equal one after undo).
    let hit = -1;
    for (let k = next; k < loaded.blocks.length; k++) {
      const b = loaded.blocks[k];
      if (b.text !== null && (b.node === node || b.node.eq(node))) {
        hit = k;
        break;
      }
    }
    if (hit >= 0) {
      const b = loaded.blocks[hit];
      next = hit + 1;
      written.push({ text: b.text, block: b, at: hit, same: true });
      kept.push(true);
      return;
    }
    const origin = loaded.blocks.find((b) => b.pos === pos && b.text !== null);
    written.push({
      text: origin
        ? merge(origin, node, loaded.env)
        : writeBlock(node, loaded.env),
      block: origin || null,
      at: origin ? loaded.blocks.indexOf(origin) : -1,
      same: !!origin && origin.node.type === node.type,
    });
    kept.push(false);
  });
  written.forEach((w, i) => {
    const last = i === written.length - 1;
    const after = written[i + 1];
    starts.push(out.length);
    out += w.text;
    out += w.block
      ? gapAfter(
          w.block,
          last,
          w.same &&
            !!after &&
            after.same &&
            after.at === w.at + 1 &&
            // HTML written in place of a block (an image resized) goes on
            // to the next blank line: one must follow it.
            (kept[i] || !w.text.startsWith("<")),
        )
      : last
        ? endGap()
        : "\n\n";
  });
  return { text: out, starts, kept };
}

// The text a top-level block writes as (write() for that one block).
function blockText(node, pos, loaded) {
  const origin = loaded.blocks.find((b) => b.pos === pos && b.text !== null);
  if (!origin) return writeBlock(node, loaded.env);
  return origin.node === node || origin.node.eq(node)
    ? origin.text
    : merge(origin, node, loaded.env);
}
const unescaped = (node) => {
  escaping = false;
  try {
    return serializeNodes([node]);
  } finally {
    escaping = true;
  }
};

// Typing as Markdown (Settings → Editing): what was just typed goes into the
// block's text as typed, without escapes, and the block is read again from
// that text. `before` is the top-level block at `pos` before the keystroke,
// `after` the same block after it (as inserted, plain text). Returns the
// block as its text now reads (`**bold**` typed: bold) when that differs
// from `after`, else null. The rest of the block keeps its own text: a
// `\*` in the note stays a literal star.
export function asTyped(loaded, pos, before, after) {
  const source = blockText(before, pos, loaded);
  const text = splice(source, unescaped(before), unescaped(after));
  if (text === null || text === source) return null;
  const back = parseBlocks(text, loaded.env);
  if (back.length !== 1 || back[0].eq(after)) return null;
  // Only formatting within the text: the blocks stay what they were. A lone
  // `#`, `-`, `>` or `$$` already reads as a heading, list, quote or formula;
  // those start with a space or Enter (editor.js), so `##` can be typed.
  if (!sameShape(back[0], after)) return null;
  return back[0];
}
function sameShape(a, b) {
  if (a.type !== b.type) return false;
  if (a.isTextblock)
    return a.type !== schema.nodes.heading || a.attrs.level === b.attrs.level;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++)
    if (!sameShape(a.child(i), b.child(i))) return false;
  return true;
}

// Where an offset in text a falls in text b (b being a with characters
// added or removed): kept text maps to itself; a removed character's place
// to the end of the kept text before it.
// With bias -1 an offset where kept text meets markup stays with the text
// before it (the end of a range), else with the text after it.
export function mapText(a, b, offset, bias = 1) {
  const runs = alignment(a, b) || roughly(a, b);
  if (bias < 0)
    for (const [aFrom, aTo, bFrom] of runs)
      if (aFrom < offset && offset <= aTo) return bFrom + offset - aFrom;
  let best = 0;
  for (const [aFrom, aTo, bFrom] of runs)
    if (aFrom <= offset) best = bFrom + Math.min(offset - aFrom, aTo - aFrom);
  return best;
}

// Runs of equal text between two long texts that differ too much for
// alignment() (a long table and its Markdown): walked side by side, taking
// up again at the nearest place where three characters agree.
function roughly(a, b, reach = 80) {
  const runs = [];
  let i = 0,
    j = 0;
  const agree = (x, y) =>
    a[x] === b[y] &&
    (x + 1 >= a.length || y + 1 >= b.length || a[x + 1] === b[y + 1]) &&
    (x + 2 >= a.length || y + 2 >= b.length || a[x + 2] === b[y + 2]);
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      const from = i,
        at = j;
      while (i < a.length && j < b.length && a[i] === b[j]) {
        i++;
        j++;
      }
      runs.push([from, i, at]);
      continue;
    }
    let found = false;
    for (let d = 1; d <= reach && !found; d++)
      for (let x = 0; x <= d; x++) {
        const y = d - x;
        if (i + x < a.length && j + y < b.length && agree(i + x, j + y)) {
          i += x;
          j += y;
          found = true;
          break;
        }
      }
    if (!found) {
      i++;
      j++;
    }
  }
  return runs;
}

// Insert text at pos as typing would (with the marks there) and keep the
// blocks' places (for tests and tools).
export function insertText(doc, loaded, pos, text) {
  const marks = doc.resolve(pos).marks();
  const tr = new Transform(doc).insert(pos, schema.text(text, marks));
  mapBlocks(loaded, tr.mapping);
  return tr.doc;
}

function toDiagramBlocks(nodes) {
  return nodes.map((node) => {
    if (
      node.type === S.code_block &&
      /^mermaid\b/i.test((node.attrs.params || "").trim())
    )
      return S.raw_block.create({
        source: serializeNodes([node]),
        kind: "diagram",
      });
    if (!node.isBlock || node.isTextblock || !node.childCount) return node;
    return node.copy(Fragment.from(toDiagramBlocks(node.content.content)));
  });
}

// Markdown text read as blocks (to close an open formula or block).
export function parseBlocks(text, env = {}) {
  try {
    return toDiagramBlocks(parser.parse(text, { ...env }).content.content);
  } catch {
    return [];
  }
}
