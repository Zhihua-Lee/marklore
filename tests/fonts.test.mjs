import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  FONT_FILES,
  FONT_PACKS,
  parseManifest,
  parseSums,
  expectedEntry,
  packState,
  megabytes,
} from "../desktop/font-catalog.mjs";
import { createFonts, offlineError } from "../desktop/fonts.mjs";
import { LEVEL1 } from "../desktop/cjk-level1.mjs";
import {
  hanShare,
  coversChinese,
  classify,
  analyzeFile,
  familiesOf,
} from "../desktop/system-fonts.mjs";
import { readCmap, tableDirectory } from "../desktop/font-sfnt.mjs";
import { subsetFont } from "../desktop/font-subset.mjs";
import { buildExportDocument } from "../desktop/export.mjs";
import { FileStore } from "../desktop/files.mjs";

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const katex = (name) =>
  path.join(project, "node_modules/katex/dist/fonts", name);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const scratch = async (name) =>
  fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `folio-${name}-`)));

test("the release manifest parses and agrees with the built-in catalog", async () => {
  const text = await fs.readFile(
    path.join(project, "tools/fonts-v1/fonts.json"),
    "utf8",
  );
  const manifest = parseManifest(text);
  assert.equal(manifest.size, FONT_FILES.length);
  for (const file of FONT_FILES) {
    const entry = expectedEntry(manifest, file);
    assert.equal(entry.sha256, file.sha256);
    assert.match(entry.licence, /OFL-1\.1/);
  }
  for (const pack of FONT_PACKS)
    assert.ok(pack.files.every((id) => FONT_FILES.some((f) => f.id === id)));
  assert.equal(megabytes(25125512), "24 MB");
  assert.equal(megabytes(955132), "0.9 MB");
});

test("a malformed manifest is refused as a whole", () => {
  const good = {
    schema: 1,
    fonts: [{ id: "x", file: "X.ttf", size: 3, sha256: "a".repeat(64) }],
  };
  assert.equal(parseManifest(JSON.stringify(good)).get("x").size, 3);
  const bad = (patch) =>
    assert.throws(() =>
      parseManifest(
        JSON.stringify({ ...good, fonts: [{ ...good.fonts[0], ...patch }] }),
      ),
    );
  bad({ file: "../evil.ttf" });
  bad({ file: "x\\y.ttf" });
  bad({ file: "font.exe" });
  bad({ sha256: "abc" });
  bad({ size: -1 });
  bad({ size: 1e12 });
  bad({ id: "Bad Id" });
  assert.throws(() => parseManifest("not json"));
  assert.throws(() => parseManifest(JSON.stringify({ schema: 2, fonts: [] })));
  assert.throws(() =>
    parseManifest(
      JSON.stringify({ schema: 1, fonts: [good.fonts[0], good.fonts[0]] }),
    ),
  );
  // A release whose hash differs from the app's record is not trusted.
  const manifest = parseManifest(JSON.stringify(good));
  assert.throws(() =>
    expectedEntry(manifest, {
      id: "x",
      file: "X.ttf",
      size: 3,
      sha256: "b".repeat(64),
    }),
  );
  assert.throws(() => expectedEntry(manifest, { id: "y" }));
  assert.deepEqual(
    [
      ...parseSums(
        `${"c".repeat(64)}  A.ttf\r\n${"D".repeat(64)} *B.ttf\njunk`,
      ),
    ],
    [
      ["A.ttf", "c".repeat(64)],
      ["B.ttf", "d".repeat(64)],
    ],
  );
});

test("a pack's state follows its files", () => {
  const pack = { id: "p", files: ["a", "b"], size: 200 };
  assert.deepEqual(packState(pack, {}), { state: "absent" });
  assert.deepEqual(
    packState(pack, {
      a: { state: "ready", received: 100 },
      b: { state: "ready" },
    }),
    { state: "ready" },
  );
  assert.deepEqual(
    packState(pack, {
      a: { state: "ready", received: 100 },
      b: { state: "downloading", received: 50 },
    }),
    { state: "downloading", progress: 75 },
  );
  assert.deepEqual(packState(pack, { a: { state: "failed", error: "x" } }), {
    state: "failed",
    error: "x",
  });
});

test("Chinese coverage: at least 99 % of the 3,500 first-level characters", () => {
  const chars = [...LEVEL1];
  assert.equal(chars.length, 3500);
  assert.equal(new Set(chars).size, 3500);
  const codes = chars.map((c) => c.codePointAt(0));
  const covering = (n) => {
    const set = new Set(codes.slice(0, n));
    return (cp) => (set.has(cp) ? 1 : 0);
  };
  assert.equal(hanShare(covering(3500)), 1);
  assert.ok(coversChinese(hanShare(covering(3465))));
  assert.ok(!coversChinese(hanShare(covering(3464))));
  const face = (patch) => ({
    names: ["Some Face"],
    latin: true,
    han: 0,
    mono: false,
    familyClass: 0,
    panose: [0, 0, 0],
    ...patch,
  });
  assert.equal(classify(face({ names: ["SimSun"], han: 1 })), "song");
  assert.equal(classify(face({ names: ["KaiTi"], han: 1 })), "kai");
  assert.equal(classify(face({ names: ["Foo 圆体"], han: 1 })), "yuan");
  assert.equal(classify(face({ names: ["Foo Hei"], han: 0.995 })), "hei");
  assert.equal(classify(face({ names: ["Foo Mono SC"], han: 1 })), "mono");
  // A face with Han but not enough for Chinese text (Japanese, Korean).
  assert.equal(classify(face({ names: ["Yu Gothic"], han: 0.9 })), "other");
  assert.equal(classify(face({ names: ["SimSun"], han: 0.5 })), "other");
  assert.equal(classify(face({ names: ["Georgia"] })), "latin-serif");
  assert.equal(classify(face({ panose: [2, 3, 0] })), "latin-serif");
  assert.equal(classify(face({ familyClass: 8 })), "latin-sans");
  assert.equal(classify(face({ mono: true })), "mono");
  assert.equal(classify(face({ latin: false })), "other");
});

test("an installed font is read from its tables", async () => {
  const [face] = await analyzeFile(katex("KaTeX_Main-Regular.ttf"));
  assert.equal(face.family, "KaTeX_Main");
  assert.equal(face.latin, true);
  assert.equal(face.han, 0);
  const [mono] = await analyzeFile(katex("KaTeX_Typewriter-Regular.ttf"));
  assert.equal(mono.family, "KaTeX_Typewriter");
  const families = familiesOf([
    face,
    { ...face, weight: 700 },
    { ...face, family: "Sym", symbol: true },
  ]);
  assert.deepEqual(
    families.map((f) => f.family),
    ["KaTeX_Main"],
  );
});

test("export subsets keep the used glyphs and empty the rest", async () => {
  const bytes = await fs.readFile(katex("KaTeX_Main-Regular.ttf"));
  const out = subsetFont(
    bytes,
    new Set([..."ab"].map((c) => c.codePointAt(0))),
  );
  assert.ok(out.length < bytes.length);
  const outline = (font, ch) => {
    const dir = tableDirectory(font);
    const t = (n) =>
      font.subarray(dir.get(n).offset, dir.get(n).offset + dir.get(n).length);
    const g = readCmap(t("cmap")).glyph(ch.codePointAt(0));
    const long = t("head").readInt16BE(50) === 1;
    const loca = t("loca");
    const at = (i) =>
      long ? loca.readUInt32BE(4 * i) : 2 * loca.readUInt16BE(2 * i);
    return { glyph: g, length: at(g + 1) - at(g) };
  };
  for (const ch of "ab") {
    const before = outline(bytes, ch),
      after = outline(out, ch);
    assert.equal(after.glyph, before.glyph);
    // Each kept outline is padded to 4 bytes.
    assert.equal(after.length, before.length + ((4 - (before.length % 4)) % 4));
  }
  assert.ok(outline(bytes, "z").length > 0);
  assert.equal(outline(out, "z").length, 0);
  // Table checksums and the whole-file adjustment are consistent.
  const sum = (buf) => {
    let s = 0;
    const padded = Buffer.concat([
      buf,
      Buffer.alloc((4 - (buf.length % 4)) % 4),
    ]);
    for (let i = 0; i < padded.length; i += 4)
      s = (s + padded.readUInt32BE(i)) >>> 0;
    return s;
  };
  assert.equal(sum(out), 0xb1b0afba);
});

test("export embeds a downloaded face as a subset, and refuses one not on disk", async () => {
  const temp = await scratch("font-export");
  try {
    const dist = path.join(temp, "dist");
    await fs.mkdir(path.join(dist, "assets"), { recursive: true });
    await fs.writeFile(path.join(temp, "THIRD-PARTY-NOTICES.txt"), "notices");
    const source = path.join(temp, "n.md");
    await fs.writeFile(source, "x");
    const files = new FileStore(),
      doc = await files.open(source);
    const payload = {
      format: "html",
      name: "n.md",
      fileId: doc.id,
      html: "<p>ab</p>",
      fontText: "ab",
      css: "@font-face{font-family:'Marklore WenKai';src:url(user-fonts/LXGWWenKaiScreen-Regular.ttf) format(\"truetype\")}",
      images: [],
      warnings: [],
    };
    const full = await fs.readFile(katex("KaTeX_Main-Regular.ttf"));
    const html = await buildExportDocument(
      payload,
      files,
      dist,
      undefined,
      (name) =>
        name === "LXGWWenKaiScreen-Regular.ttf"
          ? katex("KaTeX_Main-Regular.ttf")
          : null,
    );
    const embedded = html.match(/data:font\/ttf;base64,([A-Za-z0-9+/=]+)/)?.[1];
    assert.ok(embedded);
    assert.ok(Buffer.from(embedded, "base64").length < full.length);
    assert.doesNotMatch(html, /user-fonts\//);
    await assert.rejects(buildExportDocument(payload, files, dist), /LXGW/);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});

// A local feed: the manifest and files of a tiny catalog, with switches for
// a corrupted file and a slow one.
async function feedServer(
  fontsById,
  { corrupt = new Set(), slow = new Set() } = {},
) {
  const manifest = {
    schema: 1,
    fonts: [...fontsById.values()].map(({ id, file, bytes }) => ({
      id,
      file,
      size: bytes.length,
      sha256: sha(bytes),
      licence: "OFL-1.1",
    })),
  };
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    const name = decodeURIComponent(req.url.slice(1));
    if (name === "fonts.json") return res.end(JSON.stringify(manifest));
    const font = [...fontsById.values()].find((f) => f.file === name);
    if (!font) {
      res.statusCode = 404;
      return res.end();
    }
    let body = font.bytes;
    if (corrupt.has(font.id)) {
      body = Buffer.from(body);
      body[0] ^= 0xff;
    }
    if (!slow.has(font.id)) return res.end(body);
    res.write(body.subarray(0, 10));
    const timer = setTimeout(() => res.end(body.subarray(10)), 5000);
    res.on("close", () => clearTimeout(timer));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}

const tinyCatalog = () => {
  const make = (id, file, size) => {
    const bytes = Buffer.alloc(size, id.length);
    bytes.write(id);
    return { id, file, bytes };
  };
  const list = [
    make("one", "One.ttf", 3000),
    make("two", "Two.ttf", 50000),
    make("two-i", "Two-I.ttf", 70000),
  ];
  const fontsById = new Map(list.map((f) => [f.id, f]));
  const files = list.map(({ id, file, bytes }) => ({
    id,
    file,
    size: bytes.length,
    sha256: sha(bytes),
    family: id,
    weight: "400",
    style: "normal",
  }));
  const packs = [
    { id: "one", files: ["one"], size: 3000 },
    { id: "two", files: ["two", "two-i"], size: 120000 },
  ];
  return { fontsById, files, packs };
};

test("download, verify, cache, remove: the font cache", async () => {
  const dir = path.join(await scratch("fonts"), "fonts");
  const { fontsById, files, packs } = tinyCatalog();
  const feed = await feedServer(fontsById);
  const events = [];
  try {
    const fonts = createFonts({
      dir,
      feed: feed.url,
      fetch,
      files,
      packs,
      onChange: (s) => events.push(s),
    });
    assert.equal((await fonts.status()).packs.two.state, "absent");
    await fonts.download("two");
    const done = await fonts.status();
    assert.equal(done.packs.two.state, "ready");
    assert.equal(done.packs.one.state, "absent");
    assert.ok(events.some((e) => e.packs.two.state === "downloading"));
    assert.equal(fonts.path("Two.ttf"), path.join(dir, "Two.ttf"));
    assert.equal(fonts.path("One.ttf"), null);
    assert.deepEqual((await fs.readdir(dir)).sort(), [
      "Two-I.ttf",
      "Two.ttf",
      "verified.json",
    ]);
    // A new start reads the record instead of hashing again.
    const again = createFonts({ dir, feed: feed.url, fetch, files, packs });
    assert.equal((await again.status()).packs.two.state, "ready");
    // A file changed on disk is no longer trusted.
    await fs.appendFile(path.join(dir, "Two-I.ttf"), "x");
    const changed = createFonts({ dir, feed: feed.url, fetch, files, packs });
    assert.equal((await changed.status()).packs.two.state, "absent");
    await again.remove("two");
    assert.equal((await again.status()).packs.two.state, "absent");
    assert.deepEqual(await fs.readdir(dir), ["verified.json"]);
  } finally {
    await feed.close();
    await fs.rm(path.dirname(dir), { recursive: true, force: true });
  }
});

test("a mismatched download is deleted and reported, never used", async () => {
  const dir = path.join(await scratch("fonts-bad"), "fonts");
  const { fontsById, files, packs } = tinyCatalog();
  const feed = await feedServer(fontsById, { corrupt: new Set(["one"]) });
  try {
    const fonts = createFonts({
      dir,
      feed: feed.url,
      fetch,
      files,
      packs,
      messages: { mismatch: "checksum mismatch" },
    });
    await assert.rejects(fonts.download("one"), /checksum mismatch/);
    const state = await fonts.status();
    assert.equal(state.packs.one.state, "failed");
    assert.equal(state.packs.one.error, "checksum mismatch");
    assert.equal(fonts.path("One.ttf"), null);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally {
    await feed.close();
    await fs.rm(path.dirname(dir), { recursive: true, force: true });
  }
});

test("a canceled download leaves nothing; offline is reported", async () => {
  const dir = path.join(await scratch("fonts-cancel"), "fonts");
  const { fontsById, files, packs } = tinyCatalog();
  const feed = await feedServer(fontsById, { slow: new Set(["two"]) });
  try {
    const fonts = createFonts({ dir, feed: feed.url, fetch, files, packs });
    const running = fonts.download("two");
    for (
      let i = 0;
      i < 100 && !(await fs.readdir(dir).catch(() => [])).length;
      i++
    )
      await new Promise((r) => setTimeout(r, 20));
    fonts.cancel("two");
    await running;
    assert.equal((await fonts.status()).packs.two.state, "absent");
    assert.deepEqual(await fs.readdir(dir), []);
  } finally {
    await feed.close();
  }
  // Nothing listens on the feed's port any more.
  const offline = createFonts({
    dir,
    feed: feed.url,
    fetch,
    files,
    packs,
    messages: { offline: "offline" },
  });
  await assert.rejects(offline.download("one"));
  const state = await offline.status();
  assert.equal(state.offline, true);
  assert.equal(state.packs.one.state, "failed");
  assert.equal(state.packs.one.error, "offline");
  assert.ok(offlineError({ message: "net::ERR_INTERNET_DISCONNECTED" }));
  assert.ok(!offlineError({ message: "HTTP 404" }));
  await fs.rm(path.dirname(dir), { recursive: true, force: true });
});
