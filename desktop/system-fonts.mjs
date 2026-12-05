// The families installed on the system, by class, for Settings' font lists:
// 黑体 / 宋体 / 楷体·手写 / 圆体 / 等宽 / 西文衬线 / 西文无衬线 / 其他. Read
// from the font files themselves (Windows: %WINDIR%\Fonts and the per-user
// fonts folder), only the tables needed: names, character map, OS/2, post.
// A family counts as Chinese when it covers at least 99 % of the 3,500
// first-level common characters. The rules follow Quiet.md's font_classes.rs
// (MIT): monospace from post.isFixedPitch or PANOSE, style from OS/2
// sFamilyClass and PANOSE, else from the family's names; common families
// those get wrong are named in KNOWN.
import fs from "node:fs/promises";
import path from "node:path";
import { LEVEL1 } from "./cjk-level1.mjs";
import {
  faceOffsets,
  tableDirectory,
  directorySize,
  readNames,
  readCmap,
} from "./font-sfnt.mjs";

export const CLASSES = Object.freeze([
  "hei",
  "song",
  "kai",
  "yuan",
  "mono",
  "latin-serif",
  "latin-sans",
  "other",
]);
const CHINESE_CLASSES = new Set(["hei", "song", "kai", "yuan"]);
export const CHINESE_SHARE = 0.99;
const LEVEL1_CODES = [...LEVEL1].map((c) => c.codePointAt(0));

// The share of the first-level characters a lookup (code point → glyph id)
// has.
export function hanShare(glyph) {
  let found = 0;
  for (const cp of LEVEL1_CODES) if (glyph(cp)) found++;
  return found / LEVEL1_CODES.length;
}
export const coversChinese = (share) => share >= CHINESE_SHARE;

const KNOWN = new Map(
  Object.entries({
    hei: [
      "PingFang SC",
      "PingFang TC",
      "Heiti SC",
      "Heiti TC",
      "STHeiti",
      "Hiragino Sans GB",
      "Microsoft YaHei",
      "Microsoft YaHei UI",
      "Microsoft JhengHei",
      "Microsoft JhengHei UI",
      "DengXian",
      "SimHei",
    ],
    song: [
      "Songti SC",
      "Songti TC",
      "STSong",
      "SimSun",
      "NSimSun",
      "SimSun-ExtB",
      "SimSun-ExtG",
      "FangSong",
      "STFangsong",
      "MingLiU",
      "PMingLiU",
    ],
    kai: ["Kaiti SC", "Kaiti TC", "STKaiti", "KaiTi", "BiauKai", "DFKai-SB"],
    yuan: ["Yuanti SC", "Yuanti TC"],
    "latin-serif": [
      "Georgia",
      "Times New Roman",
      "Times",
      "Palatino",
      "Palatino Linotype",
      "Cambria",
      "Constantia",
      "Book Antiqua",
      "Sitka Text",
    ],
    "latin-sans": [
      "Arial",
      "Helvetica",
      "Helvetica Neue",
      "Segoe UI",
      "Segoe UI Variable",
      "Verdana",
      "Tahoma",
      "Calibri",
      "Candara",
      "Corbel",
      "Trebuchet MS",
      "Bahnschrift",
    ],
    mono: [
      "Consolas",
      "Courier New",
      "Cascadia Code",
      "Cascadia Mono",
      "Lucida Console",
      "Menlo",
      "Monaco",
      "SF Mono",
    ],
  }).flatMap(([cls, names]) => names.map((n) => [n.toLowerCase(), cls])),
);

// Never a choice for text.
const SYMBOLS = new Set(
  [
    "Webdings",
    "Wingdings",
    "Wingdings 2",
    "Wingdings 3",
    "Symbol",
    "Marlett",
    "MT Extra",
    "Segoe UI Emoji",
    "Segoe UI Symbol",
    "Segoe MDL2 Assets",
    "Segoe Fluent Icons",
    "HoloLens MDL2 Assets",
    "Noto Color Emoji",
    "Apple Color Emoji",
  ].map((n) => n.toLowerCase()),
);

const has = (names, keys) =>
  names.some((n) => {
    const low = n.toLowerCase();
    return keys.some((k) => low.includes(k));
  });
const MONO_WORDS = ["mono", "code", "typewriter", "courier", "console", "等宽"]; // i18n-ignore
const KAI_WORDS = [
  "楷", // i18n-ignore
  "kai",
  "手写", // i18n-ignore
  "hand",
  "行书", // i18n-ignore
  "xingkai",
  "隶", // i18n-ignore
  "libian",
  "魏碑", // i18n-ignore
  "weibei",
  "xiaolai",
  "klee",
];
const YUAN_WORDS = ["圆", "圓", "yuan", "round", "maru"]; // i18n-ignore
const SONG_WORDS = [
  "宋", // i18n-ignore
  "明", // i18n-ignore
  "song",
  "ming",
  "serif",
  "mincho",
  "myeongjo",
  "batang",
  "仿宋", // i18n-ignore
  "fang",
];
const SERIF_WORDS = [
  "serif",
  "times",
  "roman",
  "garamond",
  "book",
  "old style",
  "caslon",
  "didot",
  "bodoni",
  "minion",
];

// The class a family's names suggest.
function byNames(names, { mono, chinese }) {
  if (mono || has(names, MONO_WORDS)) return "mono";
  if (chinese) {
    if (has(names, KAI_WORDS)) return "kai";
    if (has(names, YUAN_WORDS)) return "yuan";
    if (has(names, SONG_WORDS)) return "song";
    return "hei";
  }
  if (has(names, SERIF_WORDS) && !has(names, ["sans"])) return "latin-serif";
  return "latin-sans";
}

// A face's class from what its file says: { names, latin, han, mono,
// familyClass, panose: [familyType, serifStyle] }. Chinese classes only for
// faces that cover Chinese (CHINESE_SHARE); faces with some Han but not
// enough (Japanese, Korean) and those for other scripts are "other".
export function classify({ names, latin, han, mono, familyClass, panose }) {
  const chinese = coversChinese(han);
  for (const name of names) {
    const known = KNOWN.get(name.toLowerCase());
    if (known && (!CHINESE_CLASSES.has(known) || chinese)) return known;
  }
  if (mono && latin && !chinese) return "mono";
  if (!chinese && han >= 0.2) return "other";
  if (!latin && !chinese) return "other";
  if (!chinese) {
    const [type, serif] = panose || [0, 0];
    if (
      [1, 2, 3, 4, 5, 7].includes(familyClass) ||
      (type === 2 && serif >= 2 && serif <= 10)
    )
      return "latin-serif";
    if (familyClass === 8 || (type === 2 && serif >= 11)) return "latin-sans";
  }
  return byNames(names, { mono: false, chinese });
}

export const isSymbolFamily = (name) => SYMBOLS.has(name.toLowerCase());

const FONT_FILE = /\.(?:ttf|otf|ttc|otc)$/i;

// The folders installed fonts are in, for this platform.
export function fontFolders(env = process.env, platform = process.platform) {
  if (platform === "win32")
    return [
      path.join(env.WINDIR || env.SystemRoot || "C:\\Windows", "Fonts"),
      env.LOCALAPPDATA &&
        path.join(env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"),
    ].filter(Boolean);
  if (platform === "darwin")
    return [
      "/System/Library/Fonts",
      "/Library/Fonts",
      env.HOME && path.join(env.HOME, "Library", "Fonts"),
    ].filter(Boolean);
  return [
    "/usr/share/fonts",
    "/usr/local/share/fonts",
    env.HOME && path.join(env.HOME, ".local", "share", "fonts"),
  ].filter(Boolean);
}

async function readAt(handle, offset, length) {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buf, 0, length, offset);
  return buf.subarray(0, bytesRead);
}

// The faces of one font file, analysed: [{ family, zh, names, cls, han,
// latin, italic, weight, symbol }].
export async function analyzeFile(file) {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    const head = await readAt(handle, 0, Math.min(size, 12 + 4 * 64));
    const faces = [];
    for (const offset of faceOffsets(head)) {
      if (offset + 12 > size) continue;
      const top = await readAt(handle, offset, 12);
      if (top.length < 12) continue;
      const dir = await readAt(handle, offset, directorySize(top));
      const tables = tableDirectory(dir, 0);
      const table = async (name, limit = 4 * 1024 * 1024, head = 0) => {
        const t = tables.get(name);
        if (!t || t.offset + t.length > size) return null;
        if (head) return readAt(handle, t.offset, Math.min(head, t.length));
        return t.length > limit ? null : readAt(handle, t.offset, t.length);
      };
      const names = readNames(await table("name", 1024 * 1024));
      if (!names.family) continue;
      const cmap = readCmap(await table("cmap"));
      const os2 = await table("OS/2", 4096);
      const post = await table("post", 0, 16);
      const covers = (text) =>
        [...text].every((c) => cmap.glyph(c.codePointAt(0)));
      const latin = covers("aeosAEOS");
      const han = hanShare(cmap.glyph);
      const familyClass = os2 && os2.length >= 32 ? os2[30] : 0;
      const panose =
        os2 && os2.length >= 42 ? [os2[32], os2[33], os2[35]] : [0, 0, 0];
      const fixed =
        post && post.length >= 16 ? post.readUInt32BE(12) !== 0 : false;
      const mono = latin && (fixed || (panose[0] === 2 && panose[2] === 9));
      const symbol =
        cmap.symbol ||
        familyClass === 12 ||
        panose[0] === 5 ||
        [...names.all].some(isSymbolFamily);
      const list = [...names.all];
      faces.push({
        family: names.family,
        zh: names.zh,
        names: list,
        cls: classify({ names: list, latin, han, mono, familyClass, panose }),
        han,
        latin,
        symbol,
        weight: os2 && os2.length >= 6 ? os2.readUInt16BE(4) : 400,
        italic:
          os2 && os2.length >= 64 ? (os2.readUInt16BE(62) & 1) === 1 : false,
      });
    }
    return faces;
  } finally {
    await handle.close();
  }
}

// Each family once, from the face nearest to upright regular, sorted by
// class then name: [{ family, zh, cls, han, chinese }].
export function familiesOf(faces) {
  const best = new Map();
  for (const face of faces) {
    if (face.symbol) continue;
    const key = face.family.toLowerCase();
    const score = Math.abs(face.weight - 400) + (face.italic ? 1000 : 0);
    const seen = best.get(key);
    if (!seen || score < seen.score) best.set(key, { ...face, score });
  }
  return [...best.values()]
    .map((f) => ({
      family: f.family,
      zh: f.zh && f.zh !== f.family ? f.zh : "",
      cls: f.cls,
      han: Math.round(f.han * 1000) / 1000,
      chinese: coversChinese(f.han),
    }))
    .sort(
      (a, b) =>
        CLASSES.indexOf(a.cls) - CLASSES.indexOf(b.cls) ||
        a.family.localeCompare(b.family),
    );
}

// Every family in the given folders (unreadable files are skipped).
export async function scanSystemFonts(folders = fontFolders()) {
  const faces = [];
  const seen = new Set();
  const walk = async (dir, depth) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 3) await walk(full, depth + 1);
        continue;
      }
      if (!FONT_FILE.test(entry.name) || seen.has(full.toLowerCase())) continue;
      seen.add(full.toLowerCase());
      try {
        faces.push(...(await analyzeFile(full)));
      } catch {
        /* A damaged or locked file is left out. */
      }
    }
  };
  for (const folder of folders) await walk(folder, 0);
  return familiesOf(faces);
}
