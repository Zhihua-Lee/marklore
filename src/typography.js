export const WEIGHT_STEPS = Object.freeze([300, 350, 400, 450, 500, 550]);

// Target optical weight: `auto` lifts thin low-DPI light strokes (450),
// while higher DPR, dark mode, or the v0.6.4 comparison rule stay at 400.
export function readingWeight({
  weight,
  dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1,
  theme = "light",
  autoRule = "new",
  typeface = "",
} = {}) {
  const n = Number(weight);
  if (n === 600) return 550;
  if (WEIGHT_STEPS.includes(n)) return n;
  if (autoRule === "v064") return 400;
  // Source Serif is lighter than the sans faces at the same nominal weight
  // (measured against the previous default): auto reads 100 heavier, and
  // 150 lighter again on a dark page, where light strokes spread (chosen by
  // eye with the serif tuning page, 2026-12-01). From 2x up text is drawn
  // with greyscale smoothing and light strokes hardly spread: a dark page
  // drops only 50 (chosen by eye on a 3.5x display, 2026-12-01), and a light
  // page read too heavy at 500, so both pages sit at 450 there (2026-12-04).
  if (typeface === "serif") {
    if (dpr >= 2) return 400 + 100 - SERIF_DROP_HIDPI;
    return theme === "dark"
      ? 400 + 100 - SERIF_DARK_DROP
      : (dpr <= 1.25 ? 450 : 400) + 100;
  }
  return dpr <= 1.25 && theme !== "dark" ? 450 : 400;
}

// The serif pairing's weights from its body weight. Source Serif darkens
// faster than Noto Serif SC as the weight rises (both strokes thicken in
// Latin, mostly the verticals in Song), so strong text and headings take
// their own offsets per script. Each is a CSS weight step whose Chinese face
// is pinned to its own weight (reading-fonts.js).
export const SERIF_DARK_DROP = 150;
export const SERIF_DROP_HIDPI = 50;
// Auto weight on a dark page at 2x and up: strong text and headings sit two
// steps further above the body, or they hardly stand out (2026-12-04).
export const serifEmphasisLift = ({ weight, dpr, theme }) => {
  const n = Number(weight);
  const chosen = n === 600 || WEIGHT_STEPS.includes(n);
  return !chosen && theme === "dark" && dpr >= 2 ? 100 : 0;
};
export const SERIF_OFFSETS = Object.freeze({
  body: { latin: 0, cjk: 100 },
  strong: { latin: 150, cjk: 325 },
  heading: { latin: 125, cjk: 300 },
});
export function serifWeights(body, lift = 0) {
  const at = (role) => {
    const up = role === "body" ? 0 : lift;
    return {
      weight: body + SERIF_OFFSETS[role].latin + up,
      cjk: Math.min(900, body + SERIF_OFFSETS[role].cjk + up),
    };
  };
  return { body: at("body"), strong: at("strong"), heading: at("heading") };
}

// Keep static CJK faces on CSS 400 for weights below 500 so `450` / `auto` never
// snaps static Noto Sans SC to Medium 500. Variable stacks pass plain font-weight.
export const bodyFontWeight = (targetWeight) =>
  targetWeight >= 500 ? 500 : 400;

// Always keep strong text and headings at least 150 above body weight,
// capping at 800 so all steps up to 550 keep strong emphasis contrast.
export const emphasisWeight = (bodyWeight) =>
  Math.min(800, Math.max(600, bodyWeight + 200));

// Fluid multiplier: 1.0 up to 1366 CSS px, rising linearly to 1.09 at >=1920.
export function fluidFactor(viewportWidth = 1366) {
  const t = Math.min(1, Math.max(0, (viewportWidth - 1366) / (1920 - 1366)));
  return 1 + 0.09 * t;
}

export const typefaceBase = (typeface) => (typeface === "serif" ? 16 : 18);

export function noteSize({
  typeface = "serif",
  zoom = 100,
  viewportWidth = 1366,
} = {}) {
  return (typefaceBase(typeface) * fluidFactor(viewportWidth) * zoom) / 100;
}

// Keeps only @font-face subsets whose unicode-range matches at least one
// code point present in the note so HTML export stays compact.
export function subsetFontCss(fontCss, text) {
  const used = new Set();
  for (const ch of String(text || "")) used.add(ch.codePointAt(0));
  if (!used.size) return "";
  const kept = [];
  for (const [face] of String(fontCss || "").matchAll(
    /@font-face\s*\{[^}]*\}/g,
  )) {
    const rangeSpec = face.match(/unicode-range\s*:\s*([^;]+)/i)?.[1];
    if (!rangeSpec) {
      kept.push(face);
      continue;
    }
    let hit = false;
    for (const part of rangeSpec.split(",")) {
      const m = /^U\+([0-9a-f]+)(?:-([0-9a-f]+))?$/i.exec(part.trim());
      if (!m) continue;
      const lo = parseInt(m[1], 16),
        hi = m[2] ? parseInt(m[2], 16) : lo;
      for (const cp of used) {
        if (cp >= lo && cp <= hi) {
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
    if (hit) kept.push(face);
  }
  return kept.join("\n");
}
