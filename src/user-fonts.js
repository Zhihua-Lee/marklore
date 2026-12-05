// The reading faces Marklore downloads on request (desktop/font-catalog.mjs,
// desktop/fonts.mjs) as the page sees them: their state from the main
// process, the @font-face rules of the ones on disk, and the font stacks of
// the reading, interface and code font settings. A face that is not on disk
// has no rule, so its stack falls through to the system faces after it.
import { FONT_FILES, fontFile } from "../desktop/font-catalog.mjs";

const api = typeof window !== "undefined" ? window.folio : null;

let state = { offline: false, files: {}, packs: {} };
const listeners = new Set();

export const fontState = () => state;
export const fileReady = (id) => state.files[id]?.state === "ready";
export const packReady = (id) => state.packs[id]?.state === "ready";
export const fontsAvailable = () => Boolean(api?.fonts);
// Served from the app's own origin (desktop/main.mjs), which the page's
// font-src allows; an export embeds the same path (desktop/export.mjs).
export const userFontUrl = (file) => `user-fonts/${file}`;

export function onFontState(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function setState(next) {
  if (next && typeof next === "object") state = next;
  registerFaces();
  for (const listener of listeners) listener(state);
}
export async function startFonts() {
  if (!api?.fonts) return;
  api.on("fonts", setState);
  try {
    setState(await api.fonts());
  } catch {
    /* The list shows every face as not downloaded. */
  }
}
export async function fontAction(type, id) {
  if (!api?.fontAction) return state;
  setState(await api.fontAction({ type, id }));
  return state;
}
let systemList = null;
// Installed families by class: [{ family, zh, cls, chinese }].
export function systemFonts() {
  if (!api?.systemFonts) return Promise.resolve([]);
  return (systemList ??= api.systemFonts().catch(() => {
    systemList = null;
    return [];
  }));
}

// Literata sits with Chinese a size step smaller than Source Serif at 104 %
// (its x-height is about 113 % of Source Serif's).
export const LITERATA_SIZE = "92%";

// @font-face rules of the downloaded faces other than Noto Serif SC, whose
// faces are pinned per weight with the serif pairing (reading-fonts.js).
export function userFaceCss(url = userFontUrl, ready = fileReady) {
  return FONT_FILES.filter((f) => f.id !== "noto-serif-sc" && ready(f.id))
    .map(
      (f) =>
        `@font-face {\n  font-family: '${f.family}';\n  font-style: ${f.style};\n  font-display: swap;\n  font-weight: ${f.weight};\n` +
        (f.family === "Marklore Literata"
          ? `  size-adjust: ${LITERATA_SIZE};\n`
          : "") +
        `  src: url(${url(f.file)}) format("truetype");\n}`,
    )
    .join("\n");
}
let registered = "";
function registerFaces() {
  if (typeof document === "undefined") return;
  const css = userFaceCss();
  if (css === registered) return;
  registered = css;
  let style = document.getElementById("user-fonts");
  if (!style) {
    style = document.createElement("style");
    style.id = "user-fonts";
    document.head.append(style);
  }
  style.textContent = css;
}

// The stacks, behind the faces Marklore registers: their families' own
// names (a copy installed on the system), then the system's faces.
export const UI_STACK =
  '"Inter Variable", "Marklore Sans SC", "Noto Sans SC", "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';
export const CODE_STACK =
  '"JetBrains Mono Variable", "Marklore Sans SC", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", monospace';
export const MAPLE_STACK =
  '"Marklore Maple Mono", "Maple Mono CN", "JetBrains Mono Variable", "Microsoft YaHei", "PingFang SC", monospace';
export const NOTE_STACKS = Object.freeze({
  serif:
    '"Marklore Serif Latin", "Marklore Serif SC", "Noto Serif SC", "Songti SC", SimSun, serif',
  "serif-literata":
    '"Marklore Literata", "Marklore Serif Latin", "Marklore Serif SC", "Noto Serif SC", "Songti SC", SimSun, serif',
  kai: '"Marklore WenKai", "LXGW WenKai Screen", KaiTi, STKaiti, "Kaiti SC", "Songti SC", SimSun, serif',
  balanced:
    '"Marklore Sans SC", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif',
  yahei: '"Microsoft YaHei", "Microsoft YaHei UI", "PingFang SC", sans-serif',
  classic: 'Arial, "Microsoft YaHei", "PingFang SC", sans-serif',
  book: 'Cambria, Georgia, "Songti SC", SimSun, serif',
  system: '"Microsoft YaHei", "PingFang SC", sans-serif',
});

const quoted = (family) => `"${String(family).replace(/["\\]/g, "")}"`;

// The packs each choice uses: what choosing it downloads.
export const PRESET_PACKS = Object.freeze({
  serif: ["noto-serif-sc"],
  "serif-literata": ["literata", "noto-serif-sc"],
  kai: ["lxgw-wenkai-screen"],
  balanced: ["noto-sans-sc"],
  yahei: [],
  classic: [],
  book: [],
  system: [],
});
export const UI_PACKS = Object.freeze({
  default: ["noto-sans-sc"],
  system: [],
});
export const CODE_PACKS = Object.freeze({
  jetbrains: [],
  maple: ["maple-mono-cn"],
  system: [],
});

// The three stacks a settings object asks for. A Chinese family chosen for
// reading replaces the preset (it carries its own Latin); a Latin family
// goes in front of whatever the reading font is, keeping its Chinese.
export function fontStacks(settings) {
  const typeface = NOTE_STACKS[settings.typeface] ? settings.typeface : "serif";
  let note = NOTE_STACKS[typeface];
  if (typeface === "system" && settings.readingCjk)
    note = `${quoted(settings.readingCjk)}, ${note}`;
  if (settings.readingLatin) note = `${quoted(settings.readingLatin)}, ${note}`;
  const ui =
    settings.uiFont === "system" && settings.uiFamily
      ? `${quoted(settings.uiFamily)}, ${UI_STACK}`
      : UI_STACK;
  const code =
    settings.codeFont === "maple"
      ? MAPLE_STACK
      : settings.codeFont === "system" && settings.codeFamily
        ? `${quoted(settings.codeFamily)}, ${CODE_STACK}`
        : CODE_STACK;
  return {
    note,
    ui,
    code,
    // Whether the stylesheet's stacks hold (data-typeface rules) or the page
    // sets its own.
    customNote: typeface === "system" || Boolean(settings.readingLatin),
    customUi: ui !== UI_STACK,
    customCode: code !== CODE_STACK,
  };
}

// The Marklore families a stack names that are on disk, for export.
export function downloadedIn(stack, ready = fileReady) {
  return FONT_FILES.filter(
    (f) => ready(f.id) && stack.includes(`"${f.family}"`),
  ).map((f) => f.id);
}
export { fontFile };
