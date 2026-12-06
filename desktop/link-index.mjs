// Link index for the library: which note links to which note and anchor, in
// what sentence, and which anchors each note has. Built from the Markdown
// source in the main process (nothing is rendered), kept current from the
// library watcher, and asked for a note's backlinks and for broken links.
import fs from "node:fs/promises";
import path from "node:path";
import { markdownPath } from "./files.mjs";
import { createSlugger } from "./slug.mjs";
import { searchNotes } from "./note-search.mjs";
import { leadingHeading } from "./note-names.mjs";
import { isIndexName } from "./folder-index.mjs";
import { safeWindow, safeTruncate } from "./snippet.mjs";
import { normalizeExcluded, excludedBy } from "./excluded.mjs";
import { NOTE, skippedName, isEnvironment } from "./scan-rules.mjs";

const MAX_FILES = 5000,
  MAX_DIRS = 20000,
  MAX_BYTES = 2 * 1024 * 1024,
  SNIPPET_BEFORE = 90,
  SNIPPET_AFTER = 150;

// Paths compare case-insensitively on Windows.
export const pathKey = (p) => path.resolve(p).toLowerCase();

const LINK =
  /(!?)\[((?:[^[\]\n]|\[[^\]\n]*\])*)\]\(\s*(<[^>\n]*>|[^\s)]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const ANCHOR = /<[a-z][a-z0-9]*\b[^>]*?\sid\s*=\s*["']([^"']+)["'][^>]*>/gi;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

// Inline code keeps its width (columns stay true) but cannot hold links.
const blankCode = (line) =>
  line.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (m) =>
    " ".repeat(m.length),
  );
// Readable text of a Markdown fragment: links become their text, anchors and
// emphasis markers go. Math stays as written; the renderer typesets it.
const linkText = (text) =>
  text.replace(LINK, (m, image, label) => (image ? "" : label));
const plainText = (text) =>
  linkText(text)
    .replace(/<a\b[^>]*>\s*<\/a>/gi, "")
    .replace(/\*\*|__|(?<![\\$])[*_](?=\S)|(?<=\S)[*_]/g, "")
    .replace(/\s+/g, " ")
    .trim();

function headingLabel(raw) {
  // Inline HTML in a heading: the renderer slugs its text without the tags.
  return /<[a-z/][^>]*>/i.test(raw) ? raw.replace(/<[^>]+>/g, "") : raw;
}

// A label for an explicit anchor: the bold lead of what it marks
// ("**Definition（ERM）。**"), otherwise its first words.
function anchorLabel(line) {
  // An anchor written inline (at the start of a list item) is not its name.
  line = line.replace(/<a\b[^>]*>\s*<\/a>/gi, "");
  const bold = line.match(/^\s*(?:[-*+]\s+|\d+[.)]\s+|>\s*)?\*\*(.+?)\*\*/);
  const text = plainText(bold ? bold[1] : line).replace(
    /[。．.:：，,；;]+$/,
    "",
  );
  return safeTruncate(text, 40);
}

// The paragraph around a link, as Markdown for the card: other links become
// their text, and the cut never splits a formula, code, tag or emphasis.
function snippetAround(paragraph, start, end, hit) {
  const clean = (s) => linkText(s).replace(/<a\b[^>]*>\s*<\/a>/gi, "");
  const before = clean(paragraph.slice(0, start)),
    text = before + hit + clean(paragraph.slice(end)),
    from = before.length,
    to = from + hit.length;
  let first = 0,
    last = text.length;
  if (from > SNIPPET_BEFORE) {
    first = from - SNIPPET_BEFORE;
    const space = text.slice(first, first + 30).search(/[\s，。；,.;]/);
    if (space >= 0) first += space + 1;
  }
  if (text.length - to > SNIPPET_AFTER) {
    last = to + SNIPPET_AFTER;
    const tail = text.slice(to, last);
    const stop = Math.max(tail.lastIndexOf("。"), tail.lastIndexOf(". "));
    if (stop > 60) last = to + stop + 1;
  }
  [first, last] = safeWindow(text, first, last, { keep: [from, to] });
  return (
    (first > 0 ? "…" : "") +
    text.slice(first, from).trimStart() +
    `<mark class="backlink-hit">${hit}</mark>` +
    text.slice(to, last).trimEnd() +
    (last < text.length && !/[。.]$/.test(text.slice(0, last)) ? "…" : "")
  );
}

// Parse one note: its links to local notes and its anchors.
export function parseNote(text, file) {
  const lines = text.split(/\r?\n/);
  const links = [],
    anchors = [],
    slugFor = createSlugger();
  let fence = null,
    section = "",
    pendingAnchors = [];
  const isBlank = (i) => !lines[i] || !lines[i].trim();
  // Paragraph boundaries for snippets: blank lines, headings and fences.
  const boundary = (i) =>
    isBlank(i) || ATX.test(lines[i]) || FENCE.test(lines[i]);
  const code = new Array(lines.length).fill(false);
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(FENCE);
    if (fence) {
      code[i] = true;
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length)
        fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      code[i] = true;
    }
  }
  for (let i = 0; i < lines.length; i++) {
    if (code[i]) continue;
    const line = lines[i];
    // ATX headings, and setext headings (a paragraph line underlined).
    const atx = line.match(ATX);
    const setext =
      !atx &&
      i + 1 < lines.length &&
      !code[i + 1] &&
      line.trim() &&
      !/^\s*([-*+>|]|\d+[.)])\s/.test(line) &&
      /^ {0,3}(=+|-+)\s*$/.test(lines[i + 1]);
    if (atx || setext) {
      const raw = atx ? atx[2] || "" : line.trim();
      const id = slugFor(headingLabel(raw));
      section = plainText(raw);
      const level = atx
        ? atx[1].length
        : lines[i + 1].trim().startsWith("=")
          ? 1
          : 2;
      anchors.push({ id, kind: "heading", level, line: i + 1, label: section });
      // Explicit anchors just above a heading mark the heading itself.
      for (const anchor of pendingAnchors) anchor.heading = id;
      pendingAnchors = [];
      if (setext) i++;
      continue;
    }
    const stripped = blankCode(line);
    const own = [...stripped.matchAll(ANCHOR)];
    for (const m of own) {
      const anchor = {
        id: m[1],
        kind: "explicit",
        line: i + 1,
        label: "",
        section,
      };
      anchors.push(anchor);
      pendingAnchors.push(anchor);
    }
    // A line with only anchors: what it marks is the next non-blank line.
    const onlyAnchors =
      own.length && !stripped.replace(ANCHOR, "").replace(/<\/a>/gi, "").trim();
    if (!onlyAnchors && line.trim()) {
      for (const anchor of pendingAnchors) anchor.label = anchorLabel(line);
      pendingAnchors = [];
    }
    for (const m of stripped.matchAll(LINK)) {
      if (m[1]) continue; // image
      let href = m[3];
      if (href.startsWith("<")) href = href.slice(1, -1);
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue; // web, mailto, file:
      const hash = href.indexOf("#");
      let target = hash < 0 ? href : href.slice(0, hash);
      let fragment = hash < 0 ? "" : href.slice(hash + 1);
      // As opening a link reads it: "%26" is "&", "%23" is "#".
      try {
        target = decodeURIComponent(target);
        fragment = decodeURIComponent(fragment);
      } catch {
        continue;
      }
      if (target && !markdownPath(target)) continue;
      if (!target && !fragment) continue;
      // The paragraph around the link, for the snippet.
      let top = i,
        bottom = i;
      while (top > 0 && !boundary(top - 1) && !code[top - 1]) top--;
      while (
        bottom + 1 < lines.length &&
        !boundary(bottom + 1) &&
        !code[bottom + 1]
      )
        bottom++;
      const before = lines.slice(top, i).join(" ");
      const offset = before ? before.length + 1 : 0;
      const paragraph = lines.slice(top, bottom + 1).join(" ");
      links.push({
        target: target
          ? path.resolve(path.dirname(file), target)
          : path.resolve(file),
        fragment,
        text: m[2],
        line: i + 1,
        column: m.index + 1,
        section,
        snippet: snippetAround(
          paragraph,
          offset + m.index,
          offset + m.index + m[0].length,
          m[2],
        ),
      });
    }
  }
  return { links, anchors };
}

// The notes read, with their text, links and anchors, in JavaScript. The
// native index (desktop/native-index.mjs) is a store with the same methods.
export function createNoteStore({ read = fs.readFile, stat = fs.stat } = {}) {
  const notes = new Map(); // pathKey -> { path, mtime, text, lower, links, anchors }
  // fresh: the watcher reported a write. Two quick writes can leave the same
  // modification time on Windows, so only a walk trusts it to skip a read.
  async function load(file, fresh = false) {
    const key = pathKey(file);
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size > MAX_BYTES) return notes.delete(key);
      if (!fresh && notes.get(key)?.mtime === info.mtimeMs) return;
      // Without a byte order mark: a heading on the first line is one.
      const text = (await read(file, "utf8")).replace(/^﻿/, "");
      const title = isIndexName(path.basename(file))
        ? null
        : (leadingHeading(text)?.title ?? null);
      // The text stays for full-text search (at most 5000 notes of 2 MB), with a lower-cased copy.
      notes.set(key, {
        path: file,
        mtime: info.mtimeMs,
        title,
        text,
        lower: text.toLowerCase(),
        ...parseNote(text, file),
      });
    } catch {
      notes.delete(key);
    }
  }
  return {
    async load(files, fresh = false) {
      for (const file of files) await load(file, fresh);
    },
    // Drop these notes; true when one was indexed.
    remove(files) {
      let dropped = false;
      for (const file of files) if (notes.delete(pathKey(file))) dropped = true;
      return dropped;
    },
    // Keep only these notes.
    retain(files) {
      const keep = new Set(files.map(pathKey));
      for (const key of notes.keys()) if (!keep.has(key)) notes.delete(key);
    },
    paths: () => [...notes.values()].map((note) => note.path),
    has: (file) => notes.has(pathKey(file)),
    get size() {
      return notes.size;
    },
    backlinks(file) {
      const key = pathKey(file),
        result = [];
      for (const note of notes.values()) {
        if (pathKey(note.path) === key) continue;
        for (const link of note.links)
          if (pathKey(link.target) === key)
            result.push({ ...link, source: note.path });
      }
      return result;
    },
    anchors: (file) => notes.get(pathKey(file))?.anchors ?? null,
    // A note's text in lower case, as read (null when not indexed).
    lowerOf: (file) => notes.get(pathKey(file))?.lower ?? null,
    notes: () =>
      [...notes.values()].map((note) => ({
        path: note.path,
        anchors: note.anchors,
      })),
    parse: parseNote,
    search(query, options) {
      const list = [...notes.values()].map((note) => ({
        path: note.path,
        name: path.basename(note.path),
        title: note.title,
        text: note.text,
        lower: note.lower,
      }));
      return searchNotes(list, query, options);
    },
  };
}

// Notes found in one folder are read together, at most this many at a time.
const BATCH = 200;

// onProgress: called about once a second while a library is being read.
// store: where the notes are kept (createNoteStore unless given).
export function createLinkIndex({
  read = fs.readFile,
  stat = fs.stat,
  readdir = fs.readdir,
  onProgress = null,
  store = createNoteStore({ read, stat }),
} = {}) {
  let folders = [],
    ready = Promise.resolve(),
    scanGeneration = 0,
    indexing = false,
    followed = null,
    followedWith = null,
    isExcluded = () => false;
  const inLibrary = (file) =>
    folders.some((folder) => {
      const rel = path.relative(folder, file);
      return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
    });
  // Breadth first, so the notes near the top of a large library (a whole
  // home folder on a network drive) are indexed first; the notes of each
  // folder are loaded as it is read and are searchable at once. Software
  // folders are skipped: Python and conda environments, packages and caches
  // hold no notes.
  async function scan(roots, generation, onNotes) {
    const queue = roots.map((folder) => ({ folder, root: true }));
    let notesFound = 0,
      visited = 0;
    while (queue.length && notesFound < MAX_FILES && visited < MAX_DIRS) {
      if (generation !== scanGeneration) return false;
      const { folder, root } = queue.shift();
      visited++;
      let entries;
      try {
        entries = await readdir(folder, { withFileTypes: true });
      } catch {
        continue;
      }
      if (!root && isEnvironment(entries.map((e) => e.name))) continue;
      let batch = [];
      for (const entry of entries) {
        // Not through links to elsewhere (as the tree and name search).
        if (skippedName(entry.name) || entry.isSymbolicLink?.()) continue;
        const full = path.join(folder, entry.name);
        if (isExcluded(full)) continue;
        if (entry.isDirectory()) queue.push({ folder: full, root: false });
        else if (NOTE.test(entry.name) && notesFound < MAX_FILES) {
          notesFound++;
          batch.push(full);
          if (batch.length >= BATCH) {
            await onNotes(batch);
            batch = [];
          }
        }
      }
      if (batch.length) await onNotes(batch);
    }
    return true;
  }
  return {
    // Index exactly these library folders.
    // excluded: folders the reader left out of search and backlinks.
    follow(list, excluded = []) {
      followedWith = [list, excluded];
      const next = [...new Set(list.map((folder) => path.resolve(folder)))];
      const without = normalizeExcluded(excluded);
      const signature = next.join("\n") + "\0" + without.join("\n");
      if (signature === followed) return ready;
      followed = signature;
      folders = next;
      isExcluded = excludedBy(without);
      // Notes in a newly excluded folder go at once, before the rescan.
      if (store.remove(store.paths().filter((file) => isExcluded(file))))
        onProgress?.();
      const generation = ++scanGeneration;
      indexing = true;
      ready = (async () => {
        const keep = [];
        let last = Date.now();
        const complete = await scan(folders, generation, async (files) => {
          keep.push(...files);
          await store.load(files, false);
          // While a large library is read, tell listeners now and then.
          if (Date.now() - last > 1000) {
            last = Date.now();
            onProgress?.();
          }
        });
        if (!complete) return;
        store.retain(keep);
        indexing = false;
      })();
      return ready;
    },
    // The same folders read again: a folder was renamed, moved or deleted.
    rescan() {
      if (!followedWith) return ready;
      followed = null;
      return this.follow(...followedWith);
    },
    // A file in the library was written, created, renamed or deleted.
    async changed(file) {
      if (!NOTE.test(file) || !inLibrary(file) || isExcluded(file))
        return false;
      await store.load([file], true);
      return true;
    },
    // Marklore itself renamed or moved notes or folders ([[old, new]]) and
    // rewrote notes (written): the index follows at once, without waiting
    // for the watcher. A folder moved is read again.
    async moved(moves, written = []) {
      const folders = [];
      for (const [from, to] of moves) {
        if (NOTE.test(from) && NOTE.test(to)) {
          store.remove([from]);
          if (inLibrary(to) && !isExcluded(to)) await store.load([to], true);
        } else folders.push(to);
      }
      for (const file of written) await this.changed(file);
      if (folders.length) await this.rescan();
    },
    // The indexed notes whose text holds any of these words (any case):
    // the notes that may link to an entry renamed or moved, whatever the
    // kind of link. From memory, or read from disk for a store that keeps
    // no text.
    async containing(words) {
      const wanted = words.map((w) => String(w).toLowerCase()).filter(Boolean);
      const out = [];
      if (!wanted.length) return out;
      for (const file of store.paths()) {
        let lower = store.lowerOf?.(file) ?? null;
        if (lower === null)
          try {
            lower = (await read(file, "utf8")).toLowerCase();
          } catch {
            continue;
          }
        if (wanted.some((w) => lower.includes(w))) out.push(file);
      }
      return out;
    },
    // Whether the library is still being read (some notes not yet known).
    get indexing() {
      return indexing;
    },
    // Notes (or folders of them) gone: dropped from the index now.
    forget(paths) {
      const gone = store.paths().filter((file) =>
        paths.some((p) => {
          const rel = path.relative(p, file);
          return !rel || (!rel.startsWith("..") && !path.isAbsolute(rel));
        }),
      );
      return store.remove(gone);
    },
    // Links from other notes into this one, with where they come from.
    // Answered from the notes read so far while a large library is read.
    async backlinks(file) {
      return store.backlinks(file);
    },
    // This note's anchors (headings and explicit ids), from the index or disk.
    async anchors(file) {
      const anchors = store.anchors(file);
      if (anchors) return anchors;
      return store.parse(
        (await read(file, "utf8")).replace(/^\uFEFF/, ""),
        file,
      ).anchors;
    },
    // Does a link from this note lead somewhere? "ok", "missing-file" or
    // "missing-anchor". Footnote and line anchors (#L12) are not checked.
    async status(from, href) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return "ok";
      const hash = href.indexOf("#");
      let target = hash < 0 ? href : href.slice(0, hash),
        fragment = hash < 0 ? "" : href.slice(hash + 1);
      try {
        target = decodeURIComponent(target);
        fragment = decodeURIComponent(fragment);
      } catch {
        return "ok";
      }
      if (target && !markdownPath(target)) return "ok";
      const file = target ? path.resolve(path.dirname(from), target) : from;
      try {
        if (!(await stat(file)).isFile()) return "missing-file";
      } catch {
        return "missing-file";
      }
      if (!fragment || /^L\d+(C\d+)?$/i.test(fragment) || /^fn/.test(fragment))
        return "ok";
      const anchors = await this.anchors(file).catch(() => []);
      return anchors.some((a) => a.id === fragment) ? "ok" : "missing-anchor";
    },
    // Every note in the library with its anchors, for the link picker.
    async notes() {
      return store.notes();
    },
    // Notes whose name or text holds every word of the query (note-search.mjs).
    // indexing: the library is still being read; more results may come.
    async search(query, options) {
      return {
        ...store.search(query, options),
        indexing,
        indexed: store.size,
      };
    },
    // Is this file one of the indexed library notes?
    has(file) {
      return store.has(file);
    },
    get size() {
      return store.size;
    },
  };
}
