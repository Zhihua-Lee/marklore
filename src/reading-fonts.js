// Faces of the serif pairings, generated so each script is tuned on its own:
// - Latin (Source Serif 4, bundled) is scaled with size-adjust to 104 %, where
//   it sits with Chinese by eye (it was 113 %, Literata's x-height, which made
//   Latin look large and dark beside Chinese; chosen 2026-12-01). Literata,
//   the second pairing's Latin, is a downloaded face (user-fonts.js).
// - Chinese (Noto Serif SC, downloaded on request) gets one face per requested
//   weight, pinned by the font-variation-settings descriptor to its own
//   weight: Song strokes are thinner than Latin ones at the same nominal
//   weight, and darken more slowly as the weight rises (typography.js
//   serifWeights). The variable file's default instance is its lightest
//   weight, so every face states its weight. Until the file is on disk there
//   are no Chinese faces and the stack falls through to the system's Song.
// A weight without its own face falls back to the nearest one (CSS font matching).
import latinCss from "@fontsource-variable/source-serif-4/standard.css?raw";
import latinItalicCss from "@fontsource-variable/source-serif-4/standard-italic.css?raw";
import { fileReady, userFontUrl } from "./user-fonts.js";
import { fontFile } from "../desktop/font-catalog.mjs";

export const SERIF_LATIN = "Marklore Serif Latin";
export const SERIF_CJK = "Marklore Serif SC";
export const SERIF_LATIN_SIZE = "104%";
export const CJK_BOOST = 100;
export const serifStack = `"${SERIF_LATIN}", "${SERIF_CJK}", "Noto Serif SC", "Songti SC", SimSun, serif`;
const CJK_FILE = fontFile("noto-serif-sc").file;

const faces = (css) =>
  [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]);
const family = (face, name) =>
  face.replace(/font-family:[^;]+;/, `font-family: '${name}';`);

const latinFaces = [...faces(latinCss), ...faces(latinItalicCss)].map((face) =>
  family(face, SERIF_LATIN).replace(
    /font-display:[^;]+;/,
    (display) => `${display}\n  size-adjust: ${SERIF_LATIN_SIZE};`,
  ),
);

// A weight is a CSS weight step (its Chinese face pinned CJK_BOOST heavier)
// or `{ weight, cjk }`: the step and the Chinese weight it stands for
// (typography.js serifWeights).
// `url` maps a fontsource "./files/x.woff2" reference to where the file is
// served; `cjkUrl` is the downloaded Chinese file's address, or null when it
// is not on disk (no Chinese faces then).
export function serifFaceCss(weights, url = (ref) => ref, cjkUrl = null) {
  const byStep = new Map();
  for (const w of weights) {
    const step = Math.round(Number(typeof w === "object" ? w.weight : w));
    const cjk = typeof w === "object" ? w.cjk : step + CJK_BOOST;
    if (step >= 100 && step <= 900 && !byStep.has(step))
      byStep.set(step, Math.min(900, Math.round(cjk)));
  }
  const steps = cjkUrl ? [...byStep.keys()].sort((a, b) => a - b) : [];
  const pinned = steps.map(
    (step) =>
      `@font-face {\n  font-family: '${SERIF_CJK}';\n  font-style: normal;\n  font-display: swap;\n  font-weight: ${step};\n  font-variation-settings: "wght" ${byStep.get(step)};\n  src: url(${cjkUrl}) format("truetype");\n}`,
  );
  return [
    ...latinFaces.map((face) =>
      face.replace(
        /url\((\.\/files\/[^)]+)\)/g,
        (_, ref) => `url(${url(ref)})`,
      ),
    ),
    ...pinned,
  ].join("\n");
}
// The Chinese file's address when it is on disk.
export const serifCjkUrl = (ready = fileReady) =>
  ready("noto-serif-sc") ? userFontUrl(CJK_FILE) : null;

// Served URLs of the font files (file name → URL), from one virtual module
// (vite.config.mjs) instead of a module per file.
import served from "virtual:serif-font-urls";

const servedUrl = (ref) => served[ref.slice("./files/".length)] || ref;

let appliedSteps = "";
// Keeps the page's serif faces in step with the weights in use and with the
// Chinese file being on disk.
export function applySerifFaces(weights) {
  const cjkUrl = serifCjkUrl();
  const steps = JSON.stringify([weights, cjkUrl]);
  if (steps === appliedSteps) return;
  appliedSteps = steps;
  let style = document.getElementById("serif-faces");
  if (!style) {
    style = document.createElement("style");
    style.id = "serif-faces";
    document.head.append(style);
  }
  style.textContent = serifFaceCss(weights, servedUrl, cjkUrl);
}
