// The reading faces Marklore downloads on demand instead of bundling, and how
// a release's manifest is read. Pure (no Node, Electron or DOM): the main
// process (desktop/fonts.mjs) downloads and checks the files, the page
// (src/user-fonts.js) registers the ones on disk and lists them in Settings.
//
// The files are assets of one GitHub release (tag fonts-v1) beside a
// manifest, fonts.json (name, file, size, sha256, licence, upstream, version
// of each) and SHA256SUMS. The app knows the release's address; a test points
// it at a local copy (FOLIO_FONTS_FEED).

export const FONT_FEED =
  "https://github.com/Zhihua-Lee/marklore/releases/download/fonts-v1/";
export const MANIFEST_NAME = "fonts.json";

// One entry per file. `family` is the name the page registers it under (its
// own names stay in the stacks after it, for a copy installed on the system);
// Literata is named explicitly because Windows reads its default instance as
// "Literata 12pt". `weight` is the @font-face weight: a range for the
// variable files, whose default instance is their lightest weight, so a face
// always states the weight it is drawn at.
export const FONT_FILES = Object.freeze(
  [
    {
      id: "noto-sans-sc",
      family: "Marklore Sans SC",
      file: "NotoSansSC-VF.ttf",
      size: 17772300,
      sha256:
        "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
      weight: "100 900",
      style: "normal",
    },
    {
      id: "noto-serif-sc",
      family: "Marklore Serif SC",
      file: "NotoSerifSC-VF.ttf",
      size: 25125512,
      sha256:
        "050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9",
      weight: "200 900",
      style: "normal",
    },
    {
      id: "lxgw-wenkai-screen",
      family: "Marklore WenKai",
      file: "LXGWWenKaiScreen-Regular.ttf",
      size: 26095590,
      sha256:
        "abd13364163e3cd84372b333f2fdcee9efb848634668f1c0ce5788dcd059ee61",
      weight: "400",
      style: "normal",
    },
    {
      id: "literata",
      family: "Marklore Literata",
      file: "Literata-VF.ttf",
      size: 955132,
      sha256:
        "b41138c9373112f32abb589cc22e8674b06ed4048b0c513be922bdd26f274440",
      weight: "200 900",
      style: "normal",
    },
    {
      id: "literata-italic",
      family: "Marklore Literata",
      file: "Literata-Italic-VF.ttf",
      size: 902728,
      sha256:
        "d483dfaeba9cbf4ce71d32a52ee65df82f7e35b15fff8d1011cdb242d1fcd465",
      weight: "200 900",
      style: "italic",
    },
    {
      id: "maple-mono-cn",
      family: "Marklore Maple Mono",
      file: "MapleMonoCN-Regular.ttf",
      size: 18594640,
      sha256:
        "e6338c3dca9a3bed3fb81f43c8bb8feca3b6ad54829f5a3229527d030a321dbd",
      weight: "400",
      style: "normal",
    },
    {
      id: "maple-mono-cn-italic",
      family: "Marklore Maple Mono",
      file: "MapleMonoCN-Italic.ttf",
      size: 19322512,
      sha256:
        "5dfb139185ce283fae76c678145fbd161bbd6b7dd9d7fd538da26889cbe87022",
      weight: "400",
      style: "italic",
    },
  ].map(Object.freeze),
);

// What the owner downloads or removes as one: a face and its italic.
export const FONT_PACKS = Object.freeze(
  [
    { id: "noto-sans-sc", files: ["noto-sans-sc"] },
    { id: "noto-serif-sc", files: ["noto-serif-sc"] },
    { id: "lxgw-wenkai-screen", files: ["lxgw-wenkai-screen"] },
    { id: "literata", files: ["literata", "literata-italic"] },
    { id: "maple-mono-cn", files: ["maple-mono-cn", "maple-mono-cn-italic"] },
  ].map((pack) =>
    Object.freeze({
      ...pack,
      files: Object.freeze(pack.files),
      size: pack.files.reduce(
        (sum, id) => sum + FONT_FILES.find((f) => f.id === id).size,
        0,
      ),
    }),
  ),
);

export const fontFile = (id) => FONT_FILES.find((f) => f.id === id) || null;
export const fontPack = (id) => FONT_PACKS.find((p) => p.id === id) || null;

const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(?:ttf|otf)$/;
const SHA256 = /^[0-9a-f]{64}$/;
// A font file larger than this is not one of ours.
export const MAX_FONT_BYTES = 64 * 1024 * 1024;

// fonts.json → Map id → { id, file, size, sha256, licence, upstream, version }.
// Anything malformed is refused as a whole: a manifest is trusted for the
// hashes it states, so a partial reading would be worse than none.
export function parseManifest(text) {
  let data;
  try {
    data = typeof text === "string" ? JSON.parse(text) : text;
  } catch {
    throw Error("manifest: not JSON");
  }
  if (!data || typeof data !== "object" || data.schema !== 1)
    throw Error("manifest: unknown schema");
  if (
    !Array.isArray(data.fonts) ||
    !data.fonts.length ||
    data.fonts.length > 64
  )
    throw Error("manifest: no fonts");
  const fonts = new Map(),
    files = new Set();
  for (const entry of data.fonts) {
    if (!entry || typeof entry !== "object") throw Error("manifest: bad entry");
    const { id, file, size } = entry;
    const sha256 = String(entry.sha256 || "").toLowerCase();
    if (typeof id !== "string" || !/^[a-z0-9-]{1,64}$/.test(id))
      throw Error("manifest: bad id");
    if (typeof file !== "string" || !SAFE_FILE.test(file))
      throw Error(`manifest: bad file for ${id}`);
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_FONT_BYTES)
      throw Error(`manifest: bad size for ${id}`);
    if (!SHA256.test(sha256)) throw Error(`manifest: bad sha256 for ${id}`);
    if (fonts.has(id) || files.has(file))
      throw Error(`manifest: duplicate ${id}`);
    files.add(file);
    fonts.set(id, {
      id,
      file,
      size,
      sha256,
      licence: String(entry.licence || ""),
      upstream: String(entry.upstream || ""),
      version: String(entry.version || ""),
    });
  }
  return fonts;
}

// "<sha256>  <name>" lines, as sha256sum writes them.
export function parseSums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.match(/^([0-9a-f]{64})\s+\*?(.+?)\s*$/i);
    if (match) sums.set(match[2], match[1].toLowerCase());
  }
  return sums;
}

// The manifest entry a file of the catalog is downloaded by. The hash this
// app was built with must agree with the release's: a changed manifest is
// refused rather than trusted for a file the app already knows.
export function expectedEntry(manifest, file) {
  const entry = manifest.get(file.id);
  if (!entry) throw Error(`manifest: ${file.id} missing`);
  if (
    entry.file !== file.file ||
    entry.size !== file.size ||
    entry.sha256 !== file.sha256
  )
    throw Error(`manifest: ${file.id} differs from the built-in record`);
  return entry;
}

// A pack's state from its files' ("absent", "downloading", "ready",
// "failed"): ready only when all are; any download in flight shows; a
// failure shows until retried.
export function packState(pack, files) {
  const states = pack.files.map((id) => files[id] || { state: "absent" });
  const received = states.reduce((n, s) => n + (s.received || 0), 0);
  const progress = Math.min(
    99,
    Math.floor((100 * received) / Math.max(1, pack.size)),
  );
  if (states.some((s) => s.state === "downloading"))
    return { state: "downloading", progress };
  const failed = states.find((s) => s.state === "failed");
  if (failed) return { state: "failed", error: failed.error || "" };
  if (states.every((s) => s.state === "ready")) return { state: "ready" };
  return { state: "absent" };
}

// Megabytes as the picker shows them: "17 MB", "0.9 MB".
export const megabytes = (bytes) => {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
};
