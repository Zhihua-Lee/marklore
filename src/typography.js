export const WEIGHT_STEPS = Object.freeze([300, 350, 400, 450, 500, 550]);

const isChosenWeight = (weight) => {
  const n = Number(weight);
  return n === 600 || WEIGHT_STEPS.includes(n);
};

// Serif pairing weights when the weight setting is on Auto (D, 2026-12-05):
// applies at every display scale, with headings keeping their -25 offset from
// strong in both Latin and Chinese.
export const SERIF_AUTO_WEIGHTS = Object.freeze({
  light: Object.freeze({
    body: Object.freeze({ weight: 400, cjk: 500 }),
    strong: Object.freeze({ weight: 750, cjk: 900 }),
    heading: Object.freeze({ weight: 725, cjk: 875 }),
  }),
  dark: Object.freeze({
    body: Object.freeze({ weight: 350, cjk: 450 }),
    strong: Object.freeze({ weight: 750, cjk: 900 }),
    heading: Object.freeze({ weight: 725, cjk: 875 }),
  }),
});

// Target optical weight: `auto` lifts thin low-DPI light strokes (450) for
// sans typefaces, while serif Auto uses SERIF_AUTO_WEIGHTS at every scale.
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
  if (typeface === "serif") {
    return theme === "dark"
      ? SERIF_AUTO_WEIGHTS.dark.body.weight
      : SERIF_AUTO_WEIGHTS.light.body.weight;
  }
  return dpr <= 1.25 && theme !== "dark" ? 450 : 400;
}

// The serif pairing's weights from an explicit body weight. Source Serif
// darkens faster than Noto Serif SC as the weight rises (both strokes thicken
// in Latin, mostly the verticals in Song), so strong text and headings take
// their own offsets per script. Each is a CSS weight step whose Chinese face
// is pinned to its own weight (reading-fonts.js).
export const SERIF_OFFSETS = Object.freeze({
  body: { latin: 0, cjk: 100 },
  strong: { latin: 150, cjk: 325 },
  heading: { latin: 125, cjk: 300 },
});
export function serifWeights(
  body,
  { weight, theme = "light", autoRule = "new" } = {},
) {
  if (weight !== undefined && !isChosenWeight(weight) && autoRule !== "v064") {
    return theme === "dark"
      ? SERIF_AUTO_WEIGHTS.dark
      : SERIF_AUTO_WEIGHTS.light;
  }
  const at = (role) => ({
    weight: body + SERIF_OFFSETS[role].latin,
    cjk: Math.min(900, body + SERIF_OFFSETS[role].cjk),
  });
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
