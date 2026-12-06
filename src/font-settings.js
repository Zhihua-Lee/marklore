// Settings → Reading: the reading, interface and code font lists and the
// list of Marklore's downloadable faces. Each font list holds Marklore's
// faces on top (bundled ones, and downloadable ones with their size and
// state), then the families installed on the system, grouped by class.
// Choosing a face that is not on disk downloads it; the note switches once
// the file is checked. A Chinese family chosen for reading carries its own
// Latin; a Latin family is paired with the Chinese of the current reading
// font.
import { t, getLanguage } from "../desktop/i18n.mjs";
import { FONT_PACKS, megabytes } from "../desktop/font-catalog.mjs";
import {
  fontState,
  fontAction,
  systemFonts,
  fontsAvailable,
  onFontState,
  PRESET_PACKS,
  UI_PACKS,
  CODE_PACKS,
} from "./user-fonts.js";

const $ = (selector) => document.querySelector(selector);
const row = (id, name, control, note = "", synonyms = "") =>
  `<div class="setting"${synonyms ? ` data-synonyms="${synonyms}"` : ""}><span class="setting-text"><label for="${id}">${name}</label>${note ? `<small>${note}</small>` : ""}</span>${control}</div>`;

const packName = (id) =>
  ({
    "noto-sans-sc": t("思源黑体"),
    "noto-serif-sc": t("思源宋体"),
    "lxgw-wenkai-screen": t("霞鹜文楷"),
    literata: "Literata",
    "maple-mono-cn": "Maple Mono CN",
  })[id] || id;
const className = (cls) =>
  ({
    hei: t("黑体"),
    song: t("宋体"),
    kai: t("楷体·手写"),
    yuan: t("圆体"),
    mono: t("等宽"),
    "latin-serif": t("西文衬线"),
    "latin-sans": t("西文无衬线"),
    other: t("其他"),
  })[cls] || cls;

// The three lists: their select's id, Marklore's choices, the packs each
// needs, and how a choice is stored.
const LISTS = {
  reading: {
    select: "typeface",
    choices: () => [
      ["serif", t("Source Serif + 思源宋体")],
      ["serif-literata", t("Literata + 思源宋体")],
      ["kai", t("霞鹜文楷")],
      ["balanced", t("思源黑体")],
      ["yahei", t("微软雅黑（系统）")],
      ["classic", t("Arial / 微软雅黑")],
      ["book", t("Cambria / 宋体")],
    ],
    packs: PRESET_PACKS,
    current: (s) =>
      s.readingLatin
        ? "family:" + s.readingLatin
        : s.typeface === "system"
          ? "family:" + s.readingCjk
          : s.typeface,
    choice: (s) => (s.typeface === "system" ? "system" : s.typeface),
  },
  ui: {
    select: "ui-font",
    choices: () => [["default", t("Inter + 思源黑体（默认）")]],
    packs: UI_PACKS,
    current: (s) =>
      s.uiFont === "system" ? "family:" + s.uiFamily : "default",
    choice: (s) => s.uiFont,
  },
  code: {
    select: "code-font",
    choices: () => [
      ["jetbrains", t("JetBrains Mono（默认）")],
      ["maple", "Maple Mono CN"],
    ],
    packs: CODE_PACKS,
    current: (s) =>
      s.codeFont === "system" ? "family:" + s.codeFamily : s.codeFont,
    choice: (s) => s.codeFont,
  },
};

export const fontRowsMarkup = {
  reading: row(
    "typeface",
    t("正文字体"),
    '<select id="typeface"></select>',
    '<span id="typeface-state" class="font-state"></span>',
    t("阅读排版"),
  ),
  ui: row(
    "ui-font",
    t("界面字体"),
    '<select id="ui-font"></select>',
    '<span id="ui-font-state" class="font-state"></span>',
  ),
  code: row(
    "code-font",
    t("代码字体"),
    '<select id="code-font"></select>',
    '<span id="code-font-state" class="font-state"></span>',
  ),
  packs: `<div class="setting setting-list" id="font-packs-row" data-synonyms="${t("字体下载")}"><span class="setting-text"><span id="font-packs-label">${t("Marklore 字体")}</span><small id="font-packs-note"></small></span></div>
    <ul id="font-packs" class="font-packs" aria-labelledby="font-packs-label"></ul>`,
};

const packStates = (ids) =>
  ids.map((id) => fontState().packs[id] || { state: "absent" });

// A choice's download state: null when it needs nothing downloaded.
function choiceState(ids) {
  if (!ids?.length || !fontsAvailable()) return null;
  const states = packStates(ids);
  if (states.every((s) => s.state === "ready")) return { state: "ready" };
  const running = states.find((s) => s.state === "downloading");
  if (running)
    return {
      state: "downloading",
      label: t("下载中 {percent}%", { percent: running.progress || 0 }),
    };
  const failed = states.find((s) => s.state === "failed");
  if (failed)
    return { state: "failed", label: t("失败，重试"), error: failed.error };
  const size = ids
    .filter((_, i) => states[i].state !== "ready")
    .reduce((n, id) => n + FONT_PACKS.find((p) => p.id === id).size, 0);
  return {
    state: "absent",
    label: t("下载 ({size})", { size: megabytes(size) }),
  };
}

const optionText = (name, ids) => {
  const state = choiceState(ids);
  return state && state.state !== "ready" ? `${name} · ${state.label}` : name;
};

let families = null;
const familyLabel = (f) => (getLanguage() === "zh" && f.zh ? f.zh : f.family);

function buildSelect(kind, settings) {
  const list = LISTS[kind],
    select = $("#" + list.select);
  const top = document.createElement("optgroup");
  top.label = t("Marklore 字体");
  for (const [value, name] of list.choices()) {
    const option = new Option(optionText(name, list.packs[value]), value);
    option.dataset.name = name;
    top.append(option);
  }
  const groups = [top];
  if (!fontsAvailable()) {
    /* The browser demo lists Marklore's faces only. */
  } else if (!families) {
    const wait = document.createElement("optgroup");
    wait.label = t("系统字体");
    const option = new Option(t("正在读取系统字体…"), "");
    option.disabled = true;
    wait.append(option);
    groups.push(wait);
  } else {
    const order = [...new Set(families.map((f) => f.cls))];
    if (kind === "code" && order.includes("mono"))
      (order.splice(order.indexOf("mono"), 1), order.unshift("mono"));
    for (const cls of order) {
      const group = document.createElement("optgroup");
      group.label = className(cls);
      for (const f of families.filter((x) => x.cls === cls))
        group.append(new Option(familyLabel(f), "family:" + f.family));
      groups.push(group);
    }
  }
  // A family chosen earlier that is no longer installed stays listed.
  const current = list.current(settings);
  if (
    current.startsWith("family:") &&
    !groups.some((g) => [...g.children].some((o) => o.value === current))
  ) {
    const gone = document.createElement("optgroup");
    gone.label = t("未找到的字体");
    gone.append(new Option(current.slice(7), current));
    groups.push(gone);
  }
  select.replaceChildren(...groups);
  select.value = current;
}

// The line under a list: the current choice's download state, with its
// action, and a Latin pairing that can be undone.
function paintState(kind, settings) {
  const list = LISTS[kind],
    line = $(`#${list.select}-state`);
  const ids = list.packs[list.choice(settings)] || [];
  const state = choiceState(ids);
  const parts = [];
  if (state?.state === "downloading")
    parts.push(
      `<span>${state.label}</span><button type="button" data-font-action="cancel" data-packs="${ids.join(" ")}">${t("取消")}</button>`,
    );
  else if (state?.state === "absent")
    parts.push(
      `<span>${t("未下载，暂用系统字体")}</span><button type="button" data-font-action="download" data-packs="${ids.join(" ")}">${state.label}</button>`,
    );
  else if (state?.state === "failed")
    parts.push(
      `<span></span><button type="button" data-font-action="download" data-packs="${ids.join(" ")}">${t("重试")}</button>`,
    );
  if (kind === "reading" && settings.readingLatin)
    parts.push(
      `<span></span><button type="button" data-font-action="unpair">${t("取消西文搭配")}</button>`,
    );
  line.dataset.state = state?.state || "";
  line.innerHTML = parts.join("");
  // Text set apart from the markup: an error or a family name is not HTML.
  const spans = line.querySelectorAll("span");
  if (state?.state === "failed" && spans[0])
    spans[0].textContent = state.error || t("下载失败");
  if (kind === "reading" && settings.readingLatin)
    spans[spans.length - 1].textContent = t("西文用 {family}", {
      family: settings.readingLatin,
    });
}

function paintPacks() {
  const listEl = $("#font-packs"),
    note = $("#font-packs-note"),
    group = $("#font-packs-group"),
    summary = $("#font-packs-summary");
  const available = fontsAvailable();
  $("#font-packs-row").hidden = listEl.hidden = !available;
  if (group) group.hidden = !available;
  if (!available) return;
  const state = fontState();
  if (summary) {
    const ready = FONT_PACKS.filter(
      (pack) => state.packs[pack.id]?.state === "ready",
    ).length;
    summary.textContent = t("已下载 {ready}/{total}", {
      ready,
      total: FONT_PACKS.length,
    });
  }
  note.textContent = state.offline
    ? t("离线：无法连接字体服务器，正文暂用系统字体")
    : t("按需从 Marklore 的发布页下载，校验后存在数据文件夹；删除即释放磁盘");
  listEl.replaceChildren(
    ...FONT_PACKS.map((pack) => {
      const s = state.packs[pack.id] || { state: "absent" };
      const item = document.createElement("li");
      item.dataset.pack = pack.id;
      item.dataset.state = s.state;
      const name = document.createElement("span");
      name.className = "font-pack-name";
      name.textContent = packName(pack.id);
      const text = document.createElement("span");
      text.className = "font-pack-state";
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.packs = pack.id;
      const size = megabytes(pack.size);
      if (s.state === "ready") {
        text.textContent = t("已下载 · {size}", { size });
        button.dataset.fontAction = "remove";
        button.textContent = t("删除");
      } else if (s.state === "downloading") {
        text.textContent = t("下载中 {percent}%", { percent: s.progress || 0 });
        button.dataset.fontAction = "cancel";
        button.textContent = t("取消");
      } else if (s.state === "failed") {
        text.textContent = s.error || t("下载失败");
        button.dataset.fontAction = "download";
        button.textContent = t("重试");
      } else {
        text.textContent = size;
        button.dataset.fontAction = "download";
        button.textContent = t("下载");
      }
      button.setAttribute(
        "aria-label",
        `${button.textContent} ${packName(pack.id)}`,
      );
      item.append(name, text, button);
      return item;
    }),
  );
}

const startDownloads = (ids) => {
  for (const id of ids || []) {
    const s = fontState().packs[id];
    if (s?.state !== "ready" && s?.state !== "downloading")
      fontAction("download", id).catch(() => {});
  }
};

export function paintFontSettings(settings) {
  for (const kind of Object.keys(LISTS)) {
    const select = $("#" + LISTS[kind].select);
    // Rebuilt only when not open in the user's hands; option labels and the
    // state line follow progress in place.
    if (document.activeElement !== select || !select.options.length)
      buildSelect(kind, settings);
    else
      for (const option of select.querySelectorAll("option[data-name]"))
        option.textContent = optionText(
          option.dataset.name,
          LISTS[kind].packs[option.value],
        );
    paintState(kind, settings);
  }
  paintPacks();
}

export function wireFontSettings({ change, getSettings, report = () => {} }) {
  const familyOf = (value) =>
    families?.find((f) => "family:" + f.family === value) || {
      family: value.slice(7),
      chinese: false,
    };
  $("#typeface").onchange = (event) => {
    const value = event.target.value;
    if (value.startsWith("family:")) {
      const f = familyOf(value);
      if (f.chinese)
        change({ typeface: "system", readingCjk: f.family, readingLatin: "" });
      else change({ readingLatin: f.family });
      return;
    }
    change({ typeface: value, readingCjk: "", readingLatin: "" });
    startDownloads(PRESET_PACKS[value]);
  };
  $("#ui-font").onchange = (event) => {
    const value = event.target.value;
    if (value.startsWith("family:"))
      change({ uiFont: "system", uiFamily: familyOf(value).family });
    else {
      change({ uiFont: "default", uiFamily: "" });
      startDownloads(UI_PACKS.default);
    }
  };
  $("#code-font").onchange = (event) => {
    const value = event.target.value;
    if (value.startsWith("family:"))
      change({ codeFont: "system", codeFamily: familyOf(value).family });
    else {
      change({ codeFont: value, codeFamily: "" });
      startDownloads(CODE_PACKS[value]);
    }
  };
  $("#appearance").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-font-action]");
    if (!button) return;
    const action = button.dataset.fontAction;
    if (action === "unpair") return change({ readingLatin: "" });
    for (const id of (button.dataset.packs || "").split(" ").filter(Boolean))
      fontAction(action, id).catch((error) => report(error.message));
  });
  onFontState(() => paintFontSettings(getSettings()));
  // The installed families are read once, when Settings first opens.
  const dialog = $("#appearance");
  const load = () => {
    if (families || !fontsAvailable()) return;
    systemFonts().then((list) => {
      families = list;
      paintFontSettings(getSettings());
    });
  };
  new MutationObserver(() => dialog.open && load()).observe(dialog, {
    attributes: true,
    attributeFilter: ["open"],
  });
  if (dialog.open) load();
}
