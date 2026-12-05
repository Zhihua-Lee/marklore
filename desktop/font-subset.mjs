// A small TrueType subsetter for export: the downloaded reading faces are
// 1–26 MB each, so an HTML or PDF export embeds a copy that keeps only the
// glyphs the note uses. Glyph ids stay as they are (cmap, metrics, GSUB,
// GPOS and HVAR still apply unchanged); the outlines (glyf) and variations
// (gvar) of every other glyph are emptied, and the vertical metrics, which
// horizontal text never reads, are left out. Kept: the glyphs of the code
// points, everything GSUB can turn them into (ligatures, alternates, forms
// a feature selects) and the parts of composite glyphs.
import { tableDirectory, readCmap } from "./font-sfnt.mjs";

const DROPPED = new Set([
  "DSIG",
  "vhea",
  "vmtx",
  "VVAR",
  "hdmx",
  "LTSH",
  "VDMX",
]);

// Calls fn(glyph, coverageIndex) for each glyph of the coverage table at `at`.
function eachCovered(buf, at, fn) {
  const format = buf.readUInt16BE(at);
  if (format === 1) {
    const count = buf.readUInt16BE(at + 2);
    for (let i = 0; i < count; i++) fn(buf.readUInt16BE(at + 4 + 2 * i), i);
  } else if (format === 2) {
    const count = buf.readUInt16BE(at + 2);
    for (let r = 0; r < count; r++) {
      const p = at + 4 + 6 * r;
      const start = buf.readUInt16BE(p),
        end = buf.readUInt16BE(p + 2),
        index = buf.readUInt16BE(p + 4);
      for (let g = start; g <= end; g++) fn(g, index + g - start);
    }
  }
}

// Adds to `keep` every glyph a GSUB lookup can produce from glyphs in it
// (all lookups, whatever feature uses them: a superset is safe).
export function gsubClosure(gsub, keep) {
  if (!gsub || gsub.length < 10) return;
  const lookups = gsub.readUInt16BE(8);
  const count = gsub.readUInt16BE(lookups);
  const subtables = [];
  for (let i = 0; i < count; i++) {
    const lookup = lookups + gsub.readUInt16BE(lookups + 2 + 2 * i);
    const type = gsub.readUInt16BE(lookup),
      n = gsub.readUInt16BE(lookup + 4);
    for (let s = 0; s < n; s++) {
      let at = lookup + gsub.readUInt16BE(lookup + 6 + 2 * s),
        kind = type;
      if (kind === 7) {
        kind = gsub.readUInt16BE(at + 2);
        at += gsub.readUInt32BE(at + 4);
      }
      subtables.push([kind, at]);
    }
  }
  const add = (g) => {
    if (keep.has(g)) return false;
    keep.add(g);
    return true;
  };
  for (let changed = true, rounds = 0; changed && rounds < 16; rounds++) {
    changed = false;
    for (const [kind, at] of subtables) {
      const format = gsub.readUInt16BE(at);
      const coverage = at + gsub.readUInt16BE(at + 2);
      if (kind === 1) {
        if (format === 1) {
          const delta = gsub.readInt16BE(at + 4);
          eachCovered(gsub, coverage, (g) => {
            if (keep.has(g)) changed = add((g + delta) & 0xffff) || changed;
          });
        } else if (format === 2) {
          eachCovered(gsub, coverage, (g, i) => {
            if (keep.has(g))
              changed = add(gsub.readUInt16BE(at + 6 + 2 * i)) || changed;
          });
        }
      } else if (kind === 2 || kind === 3) {
        eachCovered(gsub, coverage, (g, i) => {
          if (!keep.has(g)) return;
          const seq = at + gsub.readUInt16BE(at + 6 + 2 * i);
          const n = gsub.readUInt16BE(seq);
          for (let k = 0; k < n; k++)
            changed = add(gsub.readUInt16BE(seq + 2 + 2 * k)) || changed;
        });
      } else if (kind === 4) {
        eachCovered(gsub, coverage, (g, i) => {
          if (!keep.has(g)) return;
          const set = at + gsub.readUInt16BE(at + 6 + 2 * i);
          const n = gsub.readUInt16BE(set);
          for (let k = 0; k < n; k++) {
            const lig = set + gsub.readUInt16BE(set + 2 + 2 * k);
            const parts = gsub.readUInt16BE(lig + 2);
            let all = true;
            for (let c = 1; c < parts && all; c++)
              all = keep.has(gsub.readUInt16BE(lig + 4 + 2 * (c - 1)));
            if (all) changed = add(gsub.readUInt16BE(lig)) || changed;
          }
        });
      } else if (kind === 8) {
        const back = gsub.readUInt16BE(at + 4);
        const ahead = gsub.readUInt16BE(at + 6 + 2 * back);
        const subs = at + 8 + 2 * back + 2 * ahead;
        eachCovered(gsub, coverage, (g, i) => {
          if (keep.has(g))
            changed = add(gsub.readUInt16BE(subs + 2 + 2 * i)) || changed;
        });
      }
    }
  }
}

const checksum = (buf) => {
  let sum = 0;
  const padded =
    buf.length % 4
      ? Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))])
      : buf;
  for (let i = 0; i < padded.length; i += 4)
    sum = (sum + padded.readUInt32BE(i)) >>> 0;
  return sum;
};

// An sfnt file from Map tag → Buffer.
export function buildFont(tables, flavor = 0x00010000) {
  const tags = [...tables.keys()].sort();
  const count = tags.length;
  let power = 1,
    log = 0;
  while (power * 2 <= count) ((power *= 2), log++);
  const header = Buffer.alloc(12 + 16 * count);
  header.writeUInt32BE(flavor, 0);
  header.writeUInt16BE(count, 4);
  header.writeUInt16BE(power * 16, 6);
  header.writeUInt16BE(log, 8);
  header.writeUInt16BE(count * 16 - power * 16, 10);
  let offset = header.length;
  const parts = [header];
  tags.forEach((name, i) => {
    const data = tables.get(name);
    const at = 12 + 16 * i;
    header.write(name, at, 4, "latin1");
    header.writeUInt32BE(checksum(data), at + 4);
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(data.length, at + 12);
    const pad = (4 - (data.length % 4)) % 4;
    parts.push(data, Buffer.alloc(pad));
    offset += data.length + pad;
  });
  const font = Buffer.concat(parts);
  const head = tables.has("head")
    ? font.readUInt32BE(12 + 16 * tags.indexOf("head") + 8)
    : -1;
  if (head >= 0)
    font.writeUInt32BE((0xb1b0afba - checksum(font)) >>> 0, head + 8);
  return font;
}

// The font with only the glyphs `codePoints` need. Returns null for a font
// it cannot subset (no TrueType outlines), which the caller embeds whole or
// leaves out.
export function subsetFont(buf, codePoints) {
  const dir = tableDirectory(buf, 0);
  for (const need of ["head", "maxp", "loca", "glyf", "cmap"])
    if (!dir.has(need)) return null;
  const table = (name) => {
    const t = dir.get(name);
    return t ? buf.subarray(t.offset, t.offset + t.length) : null;
  };
  const head = Buffer.from(table("head"));
  const glyphs = table("maxp").readUInt16BE(4);
  const longLoca = head.readInt16BE(50) === 1;
  const loca = table("loca"),
    glyf = table("glyf");
  const at = (g) =>
    longLoca ? loca.readUInt32BE(4 * g) : 2 * loca.readUInt16BE(2 * g);
  const cmap = readCmap(table("cmap"));
  const keep = new Set([0]);
  for (const cp of codePoints) {
    const g = cmap.glyph(cp);
    if (g > 0 && g < glyphs) keep.add(g);
  }
  gsubClosure(table("GSUB"), keep);
  for (const g of keep) if (g >= glyphs) keep.delete(g);
  // Parts of composite glyphs.
  const stack = [...keep];
  while (stack.length) {
    const g = stack.pop();
    const start = at(g),
      end = at(g + 1);
    if (end - start < 12 || glyf.readInt16BE(start) >= 0) continue;
    let p = start + 10;
    for (let guard = 0; p + 4 <= end && guard < 256; guard++) {
      const flags = glyf.readUInt16BE(p),
        part = glyf.readUInt16BE(p + 2);
      if (part < glyphs && !keep.has(part)) {
        keep.add(part);
        stack.push(part);
      }
      p += 4 + (flags & 1 ? 4 : 2);
      p += flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0;
      if (!(flags & 0x20)) break;
    }
  }
  // glyf and a long loca with the kept outlines only.
  const newLoca = Buffer.alloc(4 * (glyphs + 1));
  const kept = [];
  let size = 0;
  for (let g = 0; g < glyphs; g++) {
    newLoca.writeUInt32BE(size, 4 * g);
    if (!keep.has(g)) continue;
    const data = glyf.subarray(at(g), at(g + 1));
    const pad = (4 - (data.length % 4)) % 4;
    kept.push(data, Buffer.alloc(pad));
    size += data.length + pad;
  }
  newLoca.writeUInt32BE(size, 4 * glyphs);
  head.writeInt16BE(1, 50);
  head.writeUInt32BE(0, 8);
  const out = new Map();
  for (const name of dir.keys())
    if (!DROPPED.has(name)) out.set(name, table(name));
  out.set("head", head);
  out.set("loca", newLoca);
  out.set("glyf", kept.length ? Buffer.concat(kept) : Buffer.alloc(4));
  const gvar = table("gvar");
  if (gvar) out.set("gvar", subsetGvar(gvar, keep, glyphs));
  return buildFont(out, buf.readUInt32BE(0));
}

// gvar with the variation data of the kept glyphs only (long offsets).
function subsetGvar(gvar, keep, glyphs) {
  const axes = gvar.readUInt16BE(4),
    shared = gvar.readUInt16BE(6),
    sharedAt = gvar.readUInt32BE(8),
    count = gvar.readUInt16BE(12),
    flags = gvar.readUInt16BE(14),
    dataAt = gvar.readUInt32BE(16);
  if (count !== glyphs) return gvar;
  const long = flags & 1;
  const offset = (g) =>
    dataAt +
    (long ? gvar.readUInt32BE(20 + 4 * g) : 2 * gvar.readUInt16BE(20 + 2 * g));
  const tuples = gvar.subarray(sharedAt, sharedAt + shared * axes * 2);
  const header = Buffer.alloc(20 + 4 * (count + 1));
  gvar.copy(header, 0, 0, 20);
  const newSharedAt = header.length;
  const tuplePad = (4 - (tuples.length % 4)) % 4;
  const newDataAt = newSharedAt + tuples.length + tuplePad;
  header.writeUInt32BE(newSharedAt, 8);
  header.writeUInt16BE(flags | 1, 14);
  header.writeUInt32BE(newDataAt, 16);
  const parts = [];
  let size = 0;
  for (let g = 0; g < count; g++) {
    header.writeUInt32BE(size, 20 + 4 * g);
    if (!keep.has(g)) continue;
    const data = gvar.subarray(offset(g), offset(g + 1));
    const pad = data.length % 2;
    parts.push(data, Buffer.alloc(pad));
    size += data.length + pad;
  }
  header.writeUInt32BE(size, 20 + 4 * count);
  return Buffer.concat([header, tuples, Buffer.alloc(tuplePad), ...parts]);
}
