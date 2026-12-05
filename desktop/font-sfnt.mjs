// Reading OpenType/TrueType files: the table directory, names, the character
// map and the few header fields Settings' font lists need. Works on Buffers
// of whole tables, so a scan of the system's fonts reads only those tables
// (desktop/system-fonts.mjs) and the export subsetter the whole file
// (desktop/font-subset.mjs).

export const tag = (buf, at) => buf.toString("latin1", at, at + 4);

// Offsets of the faces in a file: one, or each face of a collection (.ttc).
export function faceOffsets(head) {
  if (head.length >= 12 && tag(head, 0) === "ttcf") {
    const count = Math.min(head.readUInt32BE(8), 64);
    const out = [];
    for (let i = 0; i < count && 12 + 4 * i + 4 <= head.length; i++)
      out.push(head.readUInt32BE(12 + 4 * i));
    return out;
  }
  return [0];
}

// The table records of the face at `offset` of `buf` (its directory must be
// in `buf`; table offsets are from the start of the file).
export function tableDirectory(buf, offset = 0) {
  const tables = new Map();
  if (buf.length < offset + 12) return tables;
  const count = buf.readUInt16BE(offset + 4);
  for (let i = 0; i < count; i++) {
    const at = offset + 12 + 16 * i;
    if (at + 16 > buf.length) break;
    tables.set(tag(buf, at), {
      checksum: buf.readUInt32BE(at + 4),
      offset: buf.readUInt32BE(at + 8),
      length: buf.readUInt32BE(at + 12),
    });
  }
  return tables;
}
export const directorySize = (head, offset = 0) =>
  12 + 16 * head.readUInt16BE(offset + 4);

const utf16be = (buf, start, length) => {
  const swapped = Buffer.alloc(length - (length % 2));
  for (let i = 0; i + 1 < length; i += 2) {
    swapped[i] = buf[start + i + 1];
    swapped[i + 1] = buf[start + i];
  }
  return swapped.toString("utf16le");
};

// Family names of a face from its name table: `family` (typographic family,
// ID 16, else ID 1, in English) as CSS matches it, and the Chinese name the
// face gives itself (微软雅黑 for Microsoft YaHei) for the list.
export function readNames(name) {
  const out = { family: "", zh: "", all: new Set() };
  if (!name || name.length < 6) return out;
  const count = name.readUInt16BE(2),
    strings = name.readUInt16BE(4);
  const found = {};
  for (let i = 0; i < count; i++) {
    const at = 6 + 12 * i;
    if (at + 12 > name.length) break;
    const platform = name.readUInt16BE(at),
      encoding = name.readUInt16BE(at + 2),
      language = name.readUInt16BE(at + 4),
      id = name.readUInt16BE(at + 6),
      length = name.readUInt16BE(at + 8),
      start = strings + name.readUInt16BE(at + 10);
    if (id !== 1 && id !== 16) continue;
    if (start + length > name.length) continue;
    let text = "";
    if (platform === 3 || platform === 0) text = utf16be(name, start, length);
    else if (platform === 1 && encoding === 0)
      text = name.toString("latin1", start, start + length);
    else continue;
    text = text.replace(/\0/g, "").trim();
    if (!text) continue;
    out.all.add(text);
    const lang =
      platform === 3
        ? language === 0x0409
          ? "en"
          : language === 0x0804
            ? "zh"
            : language === 0x0404 || language === 0x0c04
              ? "zht"
              : "other"
        : platform === 1 && language === 0
          ? "en"
          : "other";
    found[`${id}:${lang}`] ??= text;
  }
  out.family =
    found["16:en"] || found["1:en"] || found["16:other"] || found["1:other"];
  out.zh = found["16:zh"] || found["1:zh"] || found["16:zht"] || found["1:zht"];
  out.family ||= out.zh || "";
  out.zh ||= "";
  return out;
}

// A lookup code point → glyph id from a cmap table (0 = missing), and
// whether the face is a symbol face (a Windows symbol subtable).
export function readCmap(cmap) {
  const none = { glyph: () => 0, symbol: false };
  if (!cmap || cmap.length < 4) return none;
  const count = cmap.readUInt16BE(2);
  const subtables = [];
  for (let i = 0; i < count; i++) {
    const at = 4 + 8 * i;
    if (at + 8 > cmap.length) break;
    const platform = cmap.readUInt16BE(at),
      encoding = cmap.readUInt16BE(at + 2),
      offset = cmap.readUInt32BE(at + 4);
    if (offset + 2 > cmap.length) continue;
    subtables.push({
      platform,
      encoding,
      offset,
      format: cmap.readUInt16BE(offset),
    });
  }
  const symbol = subtables.some((s) => s.platform === 3 && s.encoding === 0);
  const rank = (s) =>
    s.format === 12 &&
    ((s.platform === 3 && s.encoding === 10) || s.platform === 0)
      ? 0
      : s.format === 4 &&
          ((s.platform === 3 && (s.encoding === 1 || s.encoding === 0)) ||
            s.platform === 0)
        ? 1
        : 9;
  const best = subtables
    .filter((s) => rank(s) < 9)
    .sort((a, b) => rank(a) - rank(b))[0];
  if (!best) return { ...none, symbol };
  const o = best.offset;
  if (best.format === 12) {
    const groups = Math.min(
      cmap.readUInt32BE(o + 12),
      Math.floor((cmap.length - o - 16) / 12),
    );
    return {
      symbol,
      glyph(cp) {
        let lo = 0,
          hi = groups - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1,
            at = o + 16 + 12 * mid;
          const start = cmap.readUInt32BE(at),
            end = cmap.readUInt32BE(at + 4);
          if (cp < start) hi = mid - 1;
          else if (cp > end) lo = mid + 1;
          else return cmap.readUInt32BE(at + 8) + (cp - start);
        }
        return 0;
      },
    };
  }
  const segments = cmap.readUInt16BE(o + 6) / 2;
  const ends = o + 14,
    starts = ends + 2 * segments + 2,
    deltas = starts + 2 * segments,
    ranges = deltas + 2 * segments;
  if (ranges + 2 * segments > cmap.length) return { ...none, symbol };
  return {
    symbol,
    glyph(cp) {
      // A symbol font maps its glyphs to U+F000–U+F0FF.
      if (cp > 0xffff) return 0;
      let lo = 0,
        hi = segments - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cmap.readUInt16BE(ends + 2 * mid) < cp) lo = mid + 1;
        else hi = mid;
      }
      const start = cmap.readUInt16BE(starts + 2 * lo);
      if (cp < start || cp > cmap.readUInt16BE(ends + 2 * lo)) return 0;
      const delta = cmap.readUInt16BE(deltas + 2 * lo),
        range = cmap.readUInt16BE(ranges + 2 * lo);
      if (!range) return (cp + delta) & 0xffff;
      const at = ranges + 2 * lo + range + 2 * (cp - start);
      if (at + 2 > cmap.length) return 0;
      const g = cmap.readUInt16BE(at);
      return g ? (g + delta) & 0xffff : 0;
    },
  };
}
