// First: fixes the interface language before any module builds markup.
import "./language.js";
import { t } from "../desktop/i18n.mjs";
import { createNavigationHistory } from "./navigation-history.js";
import { createTabBar } from "./tab-bar.js";
import { createTabPreview } from "./tab-preview.js";
import { insertDerivedTab } from "./tab-groups.js";
import {
  isStartTab,
  canOpenNoteTab,
  openStartTabEntry,
  placeTab,
  removeStartTab,
  collapseIfOnlyStart,
  shouldPersistTab,
  sessionActiveKey,
} from "./start-tab.js";
import { watchTableLayout } from "./table-layout.js";
import { defaultSettings, normalizeSettings } from "./settings.js";
import { createLibrary } from "./library.js";
import {
  rewriteLinks,
  movedPathOf,
  unlinkTarget,
} from "../desktop/link-rewrite.mjs";
import {
  applyIndexOp,
  isIndexName,
  removeEntriesTo,
} from "../desktop/folder-index.mjs";
import { leadingHeading, setNoteName } from "../desktop/note-names.mjs";
import { createBreadcrumb } from "./breadcrumb.js";
import { wireSplitPane } from "./split-pane.js";
import { maxSidebarWidth, wireSidebarWidth } from "./sidebar-width.js";
import { createDocumentSync } from "./document-sync.js";
import { createMenus } from "./menus.js";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { editorSearch } from "./editor-search.js";
import {
  openSearchPanel,
  setSearchQuery,
  SearchQuery,
} from "@codemirror/search";
import { markdown } from "@codemirror/lang-markdown";
import { renderDocument } from "./document-render.js";
import { createIncrementalRender } from "./incremental-render.js";
import { isDiffDocument } from "./diff-view.js";
import { createIndexView, indexHistoryExtension } from "./folder-index-view.js";
import { createStartContents } from "./start-contents.js";
import {
  splitFront,
  withFront,
  mergeTemplate,
  templateNote,
  restampNote,
} from "./properties.js";
import {
  renderMarkdown,
  parseHeadings,
  renderHeadingLabel,
  loadMath,
  mathReady,
  mayContainMath,
  setCjkEmphasis,
} from "./markdown.js";
import {
  onHighlighterReady,
  mayContainCode,
  loadHighlighter,
} from "./highlighting.js";
import {
  atPoint,
  visibleAnchor,
  restoreAnchor,
  navigateToAnchor,
  findPosition,
  unfold,
  selectionSource,
  selectionSpan,
  constrainWordSelection,
  anchorOffset,
} from "./positions.js";
import { icon } from "./icons.js";
import {
  finishAllFoldMotions,
  prefersReducedMotion,
  shouldAnimateFold,
  wireDetailsFold,
} from "./fold-motion.js";
import { setSectionCollapsed, watchSections } from "./sections.js";
import {
  appearanceMarkup,
  applyAppearance,
  wireAppearance,
} from "./appearance.js";
import { createPreviewCache } from "./render-cache.js";
import { renderDiagrams } from "./diagrams.js";
import { createLinkPreview, splitLink } from "./link-preview.js";
import { createBacklinks } from "./backlinks.js";
import { createOutline, outlineItems } from "./outline.js";
import { createLinkHere, pastedLink } from "./link-here.js";
import { wireDesktopSettings } from "./desktop-settings.js";
import { wireCodeBlocks } from "./code-blocks.js";
import { wireFileDrop } from "./file-drop.js";
import { wireEditing, editingHighlight } from "./editing.js";
import { createSelectionTools } from "./selection-tools.js";
import { trackFormulaSelection } from "./formula-selection.js";
import { createRichEditor } from "./rich/editor.js";
import { insertImages } from "./rich/commands.js";
import { createProposals } from "./proposals.js";
import { createMarks } from "./marks.js";
import { wireAiSettings } from "./ai-settings.js";
import { createImageInsertion } from "./image-insertion.js";
import { wireImageErrors } from "./image-errors.js";
import {
  configureColorTools,
  refreshColorButtons,
  closeColorPicker,
} from "./color-picker.js";
import "./tables.css";
import "./image-layout.css";
import "./find-bar.css";
import "./library-search.css";
import "./library-index.css";
import { createFindBar } from "./find-bar.js";
import { wireSourceCopy } from "./copy-source.js";
import { createSmoothScroll } from "./smooth-scroll.js";
import { skipOffscreenBlocks } from "./offscreen-blocks.js";
import { releaseWhenQuiet } from "./memory-release.js";
import { measureAllLines } from "./editor-heights.js";
import folioLogo from "./folio.svg?raw";
import { startFonts, onFontState } from "./user-fonts.js";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/jetbrains-mono/wght-italic.css";
import "@fontsource-variable/inter";
import "katex/dist/katex.min.css";
import "./style.css";
import "./diagrams.css";
import "prosemirror-view/style/prosemirror.css";
import "prosemirror-tables/style/tables.css";
import "prosemirror-gapcursor/style/gapcursor.css";
import "./rich/rich.css";
import "./layout.css";
import "./code-blocks.css";

const $ = (s) => document.querySelector(s);
const api = window.folio;
const tabs = [],
  roots = [];
let active = null,
  lastActiveNote = null,
  lastScrollAt = 0,
  selectionTools,
  richEditor,
  richPushing = false,
  richCommentsTimer = 0,
  view,
  switching = false,
  renderingTimer,
  editsPendingSince = null,
  sessionTimer,
  maxSessionTimer,
  toastTimer,
  restoring = false;
let settings = defaultSettings(),
  currentAnchor = null;
const previewCache = createPreviewCache();
const incremental = createIncrementalRender({ cache: previewCache });
const readingHistory = createNavigationHistory();
let foldRenderSerial = 0;
let replayingHistory = false,
  pendingLocation = null,
  locationVersion = 0;
const activeNote = () => (active && !isStartTab(active) ? active : null);
configureColorTools(
  () => settings,
  (patch) => {
    Object.assign(settings, patch);
    scheduleSession();
  },
);
let editingKeys = [];
let imageInsertion, backlinks, linkHere, proposals, marks, paintAiSettings;
const typoLab =
  typeof import.meta.env !== "undefined" &&
  import.meta.env.VITE_TYPO_LAB === "1"
    ? await import("./typo-lab.js")
    : null;
// A folder's index file shown as its pages (src/folder-index-view.js).
let indexView, breadcrumb;
$("#app").innerHTML = `
<header class="topbar"><div id="panel-controls-left" class="panel-controls"><button id="sidebar-toggle" class="icon" title="${t("切换文件夹浏览")}" aria-label="${t("切换文件夹浏览")}">${icon("folder")}</button></div><button id="app-menu-toggle" class="icon brand-menu" title="${t("Marklore 菜单")}" aria-label="${t("应用菜单")}" aria-haspopup="menu" aria-expanded="false">${icon("eye")}</button><button id="tabs-back" class="icon tab-nav" aria-label="${t("向左浏览标签")}">${icon("chevronLeft")}</button><div id="tabs" role="tablist" aria-label="${t("打开的笔记")}"></div><button id="tabs-forward" class="icon tab-nav" aria-label="${t("向右浏览标签")}">${icon("chevronRight")}</button><button id="new" class="icon" aria-label="${t("新建标签页")}" title="${t("新建标签页 Ctrl+T")}">${icon("plus")}</button><div id="panel-controls-right" class="panel-controls"><button id="outline-toggle" class="icon" title="${t("切换本文目录")}" aria-label="${t("切换本文目录")}">${icon("outline")}</button></div></header>
<div class="workspace"><aside id="sidebar" class="dock" aria-label="${t("左侧栏")}"><section id="library-panel" class="side-panel"><div class="sidebar-top"><span class="eyebrow">${t("笔记库")}</span><span><button id="tree-refresh" class="icon" aria-label="${t("刷新文件树")}" title="${t("刷新文件树")}">${icon("refresh")}</button><button id="folder" class="icon" aria-label="${t("打开文件夹")}" title="${t("打开文件夹")}">${icon("plus")}</button></span></div><input id="file-filter" type="search" placeholder="${t("搜索笔记…")}" aria-label="${t("搜索笔记")}" title="${t("搜索文件名和笔记内容（Ctrl+Shift+F）")}"><div id="tree"><div class="empty-tree">${t("尚未添加文件夹")}<br><button id="folder-empty">${t("打开文件夹")}</button></div></div></section><section id="outline-panel" class="side-panel"><div class="sidebar-top"><span class="eyebrow">${t("本文目录")}</span><span><button id="outline-expand" class="icon" aria-label="${t("展开一层")}" title="${t("展开一层（Alt+Shift+]）")}" disabled>${icon("foldExpand")}</button><button id="outline-collapse" class="icon" aria-label="${t("折叠一层")}" title="${t("折叠一层（Alt+Shift+[，Shift+点击全部折叠）")}" disabled>${icon("foldCollapse")}</button></span></div><nav id="outline" aria-label="${t("本文目录")}" data-empty="${t("暂无标题")}"></nav></section></aside><div id="sidebar-resize" role="separator" aria-orientation="vertical" tabindex="0" aria-label="${t("调整侧栏宽度")}"></div>
<main><div class="toolbar"><div class="toolbar-group document-tools" role="group" aria-label="${t("文件操作")}"><button id="open" class="icon" aria-label="${t("打开文件")}" title="${t("打开文件 Ctrl+O")}">${icon("open")}</button><button id="save" class="icon" aria-label="${t("保存")}" title="${t("保存 Ctrl+S")}">${icon("save")}</button></div><div class="modes" role="group" aria-label="${t("查看模式")}"><button data-mode="read">${t("阅读")}</button><button data-mode="edit">${t("编辑")}</button><button data-mode="source">${t("源码")}</button></div><div class="toolbar-group reading-tools" role="group" aria-label="${t("阅读设置")}"><button id="marks-button" class="icon" hidden>${icon("comment")}</button><button id="proposals-button" class="icon" hidden>${icon("spark")}</button><button id="width-toggle" class="icon" aria-label="${t("切换阅读宽度")}" title="${t("切换阅读宽度")}" aria-pressed="false">${icon("width")}</button><button id="theme" class="icon" aria-label="${t("切换深浅主题")}" title="${t("切换深浅主题")}">${icon("theme")}</button><button id="weight" class="icon" title="${t("设置")}" aria-label="${t("设置")}">${icon("settings")}</button></div></div>
<section id="home" aria-labelledby="home-title" hidden><div class="start-page"><div class="start-brand">${folioLogo}<h1 id="home-title">Marklore</h1></div><p>${t("打开一篇笔记，或选择一个文件夹。")}</p><div class="start-actions"><button id="start-open">${icon("open")}<span>${t("打开文件")}</span><kbd>Ctrl O</kbd></button><button id="start-folder">${icon("folder")}<span>${t("打开文件夹")}</span><kbd>Ctrl Shift O</kbd></button><button id="start-new">${icon("plus")}<span>${t("新建笔记")}</span><kbd>Ctrl N</kbd></button></div><section class="start-recent" aria-labelledby="recent-title" hidden><div class="start-recent-head"><h2 id="recent-title">${t("最近打开")}</h2><button id="recent-clear" type="button">${t("清除记录")}</button></div><ul id="recent-list"></ul></section><section class="start-contents" aria-labelledby="contents-title" hidden><h2 id="contents-title">${t("笔记库")}</h2><div id="start-contents"></div></section></div></section>
<div id="conflict" role="alert" hidden></div><div id="proposal-bar" role="region" aria-label="${t("AI 提议")}" hidden></div><div id="panes" data-mode="read"><div id="editor-pane"><div class="pane-caption">MARKDOWN <span id="editor-position"></span></div><div id="editor"></div></div><div id="split" role="separator" aria-label="${t("调整编辑预览比例")}" aria-orientation="vertical" aria-valuemin="25" aria-valuemax="75" aria-valuenow="50" tabindex="0"></div><div id="reader" tabindex="0" aria-label="${t("笔记预览")}"><nav id="breadcrumb-read" class="note-breadcrumb" aria-label="${t("位置导航")}" hidden></nav><article id="content" class="prose"></article></div><div id="rich-reader"><nav id="breadcrumb-rich" class="note-breadcrumb" aria-label="${t("位置导航")}" hidden></nav><article id="rich" class="prose"></article></div></div>
<span id="status" class="sr-only" role="status"></span></main><aside id="right-sidebar" class="dock" aria-label="${t("右侧栏")}"></aside></div>
<div id="toast" role="status" hidden></div><div id="context" class="context" role="menu" hidden></div><div id="breadcrumb-menu" class="context breadcrumb-menu" role="menu" aria-label="${t("同级条目")}" hidden></div>
<div id="app-menu" class="context app-menu" role="menu" aria-label="${t("应用菜单")}" hidden></div>${appearanceMarkup}
<dialog id="confirm"><form method="dialog"><h2 id="confirm-title"></h2><p id="confirm-detail"></p><div class="dialog-actions"><button value="cancel">${t("取消")}</button><button value="discard">${t("放弃修改")}</button><button value="save" class="primary">${t("保存")}</button></div></form></dialog>`;

// Keep document controls beside the tabs instead of consuming a second row.
$(".topbar").insertBefore($(".toolbar"), $("#panel-controls-right"));
$(".topbar").insertBefore($(".document-tools"), $("#tabs-back"));
// File actions, tabs and reading actions form three compact groups.
$(".document-tools").append($("#app-menu-toggle"));
$("#app-menu-toggle").innerHTML = icon("export");
$("#app-menu-toggle").title = t("导出");
$("#app-menu-toggle").setAttribute("aria-label", t("导出"));
$("#app-menu").setAttribute("aria-label", t("导出"));
const tabStrip = document.createElement("div");
tabStrip.className = "tab-strip";
$(".topbar").insertBefore(tabStrip, $("#tabs-back"));
const dragSpace = document.createElement("div");
dragSpace.className = "drag-space";
dragSpace.setAttribute("aria-hidden", "true");
tabStrip.append(
  $("#tabs-back"),
  $("#tabs"),
  $("#tabs-forward"),
  $("#new"),
  dragSpace,
);
for (const side of ["left", "right"])
  $("main").prepend($("#panel-controls-" + side));

const historyControls = document.createElement("div");
historyControls.className = "history-controls";
historyControls.setAttribute("role", "group");
historyControls.setAttribute("aria-label", t("阅读历史"));
historyControls.innerHTML = `<button id="history-back" class="icon" aria-label="${t("后退")}" title="${t("后退 · Alt+←")}">${icon("chevronLeft")}</button><button id="history-forward" class="icon" aria-label="${t("前进")}" title="${t("前进 · Alt+→")}">${icon("chevronRight")}</button>`;
$(".topbar").insertBefore(historyControls, $(".document-tools"));
// macOS: the system's traffic lights sit at the toolbar's left end.
if (api?.platform === "darwin")
  document.documentElement.dataset.platform = "mac";
// Desktop (Windows): compact window controls drawn by the page, set apart at
// the toolbar's right end. main.mjs removes the system title bar.
const windowControls = document.createElement("div");
windowControls.className = "window-controls";
windowControls.setAttribute("role", "group");
windowControls.setAttribute("aria-label", t("窗口"));
windowControls.hidden = true;
windowControls.innerHTML = ["fullScreen", "minimize", "maximize", "close"]
  .map(
    (action) =>
      `<button class="window-button" data-window="${action}"></button>`,
  )
  .join("");
windowControls.addEventListener("click", (event) => {
  const action = event.target.closest("[data-window]")?.dataset.window;
  if (action) api.windowAction(action).catch(() => {});
});
$(".topbar").append(windowControls);
function showWindowState({ fullScreen, maximized, own } = {}) {
  if (own !== undefined) windowControls.hidden = !own;
  const labels = {
    fullScreen: fullScreen ? [t("退出全屏"), "F11"] : [t("全屏"), "F11"],
    minimize: [t("最小化")],
    maximize: maximized ? [t("还原")] : [t("最大化")],
    close: [t("关闭")],
  };
  const icons = {
    fullScreen: fullScreen ? "exitFullScreen" : "fullScreen",
    minimize: "minimize",
    maximize: maximized ? "restore" : "maximize",
    close: "close",
  };
  for (const button of windowControls.children) {
    const action = button.dataset.window,
      [label, key] = labels[action];
    button.innerHTML = icon(icons[action]);
    button.title = key ? label + " " + key : label;
    button.setAttribute("aria-label", label);
  }
  windowControls
    .querySelector("[data-window=fullScreen]")
    .setAttribute("aria-pressed", String(Boolean(fullScreen)));
  document.documentElement.dataset.fullScreen = String(Boolean(fullScreen));
}
showWindowState();
const tabBar = createTabBar({
  tabs,
  groups: () => settings.tabGroups,
  active: () => active,
  activate: activateTab,
  close: closeTab,
  dirty,
  changed: scheduleSession,
  showCounts: () => settings.groupCounts,
  report: (error) => toast(error.message || String(error)),
  context: (event, actions, doc) =>
    actions ? showContext(event, actions) : contextMenu(event, doc),
});
createTabPreview({
  host: $("#tabs"),
  find: (id) => tabs.find((doc) => doc.id === id),
  active: () => active,
  dirty,
});
// First: a new width un-skips blocks before tables are measured for it.
skipOffscreenBlocks($("#content"), $("#reader"));
const scheduleTableLayout = watchTableLayout($("#content"), $("#reader"));
const scheduleRichTableLayout = watchTableLayout(
  $("#rich"),
  $("#rich-reader"),
  {
    sortable: false,
    anchor: () => richEditor.anchor(),
    restore: (a) => richEditor.scrollTo(a),
  },
);
watchSections($("#content"));
// The outline panel (outline.js).
const outline = createOutline({
  nav: $("#outline"),
  content: $("#content"),
  reader: $("#reader"),
  renderLabel: renderHeadingLabel,
  // Edit mode's editor: its headings, as the note's in order.
  editor: () => {
    const doc = activeNote();
    return doc && richActive(doc) && richEditor.doc === doc
      ? { root: $("#rich .ProseMirror"), scroller: $("#rich-reader") }
      : null;
  },
  // The source pane is read by its own place.
  position: () =>
    activeNote()?.mode === "source" ? editorAnchor().from : null,
  go: (item) => {
    // An index entry: its row shown (folded entries above it unfolded),
    // not its page opened.
    if (item.kind === "entry") {
      const target = indexView.reveal(item.key ?? item.line);
      if (target && item.nested) {
        const reader = $("#reader");
        const row = target.querySelector(":scope > .ix-row") || target;
        const top =
          row.getBoundingClientRect().top -
          reader.getBoundingClientRect().top +
          reader.scrollTop -
          32;
        reader.scrollTo({
          top: Math.max(0, top),
          behavior: navigationMotion(),
        });
        return;
      }
    }
    jump(item.from);
  },
});
const smoothScroll = createSmoothScroll($("#reader"));
releaseWhenQuiet(api?.releaseMemory);
wireSourceCopy({
  host: $("#content"),
  source: () => activeNote()?.previewText,
  skip: () => !activeNote(),
  report: toast,
});
const findBar = createFindBar({
  panes: $("#panes"),
  content: $("#content"),
  reader: $("#reader"),
  // Regex, case, whole-word and replace live in the editor's search panel.
  openInSource: (query) => {
    const doc = activeNote();
    if (!doc) return;
    if (doc.mode === "read") setMode("edit");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        openSearchPanel(view);
        if (query)
          view.dispatch({
            effects: setSearchQuery.of(new SearchQuery({ search: query })),
          });
      }),
    );
  },
});

// A short message at the bottom; action: [label, fn], a button beside it
// (undo), shown a little longer.
function toast(message, action = null) {
  const box = $("#toast");
  box.textContent = message;
  if (Array.isArray(action)) {
    const button = document.createElement("button");
    button.className = "toast-action";
    button.textContent = action[0];
    button.onclick = () => {
      box.hidden = true;
      action[1]();
    };
    box.append(button);
  }
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), action ? 9000 : 5000);
}
function run(fn) {
  return (...args) =>
    Promise.resolve()
      .then(() => fn(...args))
      .catch((e) =>
        toast(
          (e.message || String(e)).replace(
            /^Error invoking remote method '[^']+': (?:Error: )?/,
            "",
          ),
        ),
      );
}
function dirty(doc) {
  if (!doc || doc.generated || isStartTab(doc)) return false;
  return doc.text !== doc.base;
}
function createStartDoc() {
  return {
    id: crypto.randomUUID(),
    kind: "start",
    fileId: null,
    path: null,
    name: t("起始页"),
    text: "",
    base: "",
    version: null,
    generated: null,
    groupId: null,
    mode: "read",
    pane: "preview",
    anchor: { from: 0, top: true },
    folds: [],
    details: null,
    state: null,
    html: null,
    htmlText: null,
    conflict: null,
    epoch: 0,
    checking: false,
  };
}
function docFrom(file = {}) {
  return {
    id: crypto.randomUUID(),
    fileId: file.id || null,
    path: file.path || null,
    name: file.name || t("未命名.md"),
    text: file.text || "",
    base: file.text || "",
    version: file.version || null,
    generated: file.generated || null,
    mode: "read",
    pane: "preview",
    anchor: { from: 0, top: true },
    folds: [],
    details: null,
    state: null,
    html: null,
    htmlText: null,
    conflict: null,
    epoch: 0,
    checking: false,
  };
}
function add(
  file,
  {
    activate = true,
    opener = null,
    replaceStart = null,
    insertAfter = null,
  } = {},
) {
  const existing = file?.generated
    ? tabs.find(
        (t) =>
          !isStartTab(t) &&
          t.generated &&
          t.generated.path?.toLowerCase() ===
            String(file.generated.path || "").toLowerCase(),
      )
    : file?.id &&
      tabs.find(
        (t) =>
          !isStartTab(t) &&
          !t.generated &&
          (t.fileId === file.id || t.path === file.path),
      );
  if (existing) {
    if (activate) {
      if (replaceStart && tabs.includes(replaceStart)) {
        removeStartTab(tabs, replaceStart);
        if (active === replaceStart) active = null;
      }
      activateTab(existing);
    }
    return existing;
  }
  if (!canOpenNoteTab(tabs)) {
    toast(t("最多同时打开 100 个标签页，请先关闭一些笔记。"));
    return null;
  }
  const doc = docFrom(file);
  placeTab(tabs, doc, {
    replaceStart,
    insertAfter,
    insertDefault: (entry) =>
      insertDerivedTab(
        tabs,
        settings.tabGroups,
        entry,
        opener && !isStartTab(opener) ? opener : null,
      ),
  });
  if (replaceStart && active === replaceStart && activate) active = null;
  if (activate) activateTab(doc);
  return doc;
}
function stateFor(doc) {
  return EditorState.create({
    doc: doc.text,
    extensions: [
      basicSetup,
      editorSearch,
      editingHighlight,
      editingKeys,
      indexHistoryExtension,
      // A diff is plain text in the editor; only notes read as Markdown.
      ...(isDiffDocument(doc) ? [] : [markdown()]),
      EditorView.lineWrapping,
      measureAllLines,
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            run(commands.save)();
            return true;
          },
        },
        {
          key: "Mod-Shift-s",
          run: () => {
            run(commands.saveAs)();
            return true;
          },
        },
      ]),
      EditorView.updateListener.of((update) => {
        if (!active || switching) return;
        if (update.docChanged) {
          selectionTools?.hide();
          readingHistory.map(active.id, update.changes);
          active.text = update.state.doc.toString();
          active.state = update.state;
          active.epoch++;
          active.htmlText = null;
          // Edits since the preview was last rendered, to map its positions.
          active.pending = active.pending
            ? active.pending.compose(update.changes)
            : update.changes;
          // The tab bar measures itself (a layout of the whole page): only
          // when the tab's unsaved mark changes.
          if (dirty(active) !== active.tabDirty) {
            active.tabDirty = dirty(active);
            updateTabs();
          }
          updateStatus();
          scheduleSession();
          // The path line names the note by its leading heading: asked
          // again only when that changes (each ask lists the folders above).
          const crumb =
            leadingHeading(active.text.slice(0, 20000))?.title ?? null;
          if (crumb !== active.crumbTitle) {
            active.crumbTitle = crumb;
            scheduleBreadcrumb();
          }
          clearTimeout(renderingTimer);
          // Typed in the editor, the note already shows; only the outline
          // follows, once typing pauses.
          if (richPushing) {
            editsPendingSince = null;
            renderingTimer = setTimeout(() => {
              if (!richActive(active)) return;
              active.headings = parseHeadings(active.text);
              updateOutline(active.headings);
            }, 1000);
            return;
          }
          const refreshEditedPreview = () => {
            if (
              (active?.text.length > 80000 || active?.formulaCount > 200) &&
              performance.now() - lastScrollAt < 140
            ) {
              renderingTimer = setTimeout(refreshEditedPreview, 150);
              return;
            }
            if (active?.mode === "source") {
              editsPendingSince = null;
              active.headings = parseHeadings(active.text);
              updateOutline(active.headings);
            } else {
              const doc = active,
                start = performance.now();
              render(true);
              doc.renderCost = performance.now() - start;
            }
          };
          // Wait for a short pause in typing, but never longer than a budget
          // from the first unrendered edit: a plain debounce kept the preview
          // still for as long as typing went on. The budget grows with the
          // note's own render cost, so rendering takes at most about a
          // quarter of the time while typing.
          const now = performance.now(),
            cost = active.renderCost ?? 0;
          editsPendingSince ??= now;
          renderingTimer = setTimeout(
            refreshEditedPreview,
            Math.max(
              0,
              Math.min(
                cost > 100 ? 160 : 40,
                editsPendingSince + Math.max(80, cost * 3) - now,
              ),
            ),
          );
        }
        if (update.selectionSet) updateStatus();
      }),
      EditorView.domEventHandlers({
        wheel: () => {
          if (active) active.pane = "editor";
          currentAnchor = null;
        },
        mousedown: () => {
          if (active) active.pane = "editor";
        },
        keydown: () => {
          if (active) active.pane = "editor";
          currentAnchor = null;
        },
        dblclick: () => {
          requestAnimationFrame(sourceToPreview);
        },
        // A link copied with "Copy link to here" (a full file:/// path)
        // becomes relative to the note it is pasted into.
        paste: (event, editor) => {
          const link = pastedLink(
            event.clipboardData?.getData("text/plain") || "",
            active,
          );
          if (!link) return false;
          event.preventDefault();
          editor.dispatch(editor.state.replaceSelection(link), {
            userEvent: "input.paste",
          });
          return true;
        },
      }),
    ],
  });
}
// Programmatic state swaps must not look like user edits to the update listener.
function setEditorState(state) {
  switching = true;
  view.setState(state);
  switching = false;
}
view = new EditorView({ state: stateFor(docFrom()), parent: $("#editor") });
editingKeys = wireEditing({
  view,
  getDocument: () => activeNote(),
  insertImage: () => imageInsertion.pick(),
  getLinkTargets: (doc) =>
    api?.linkTargets && doc?.fileId ? api.linkTargets(doc.fileId) : [],
  rich: { target: richTarget },
  addProperty: () => addProperty(),
  // An index file's undo and redo keep the keys on its entries.
  history: (action) =>
    activeNote() &&
    indexView.applies(active) &&
    active.mode !== "source" &&
    !active.preview &&
    !active.generated &&
    indexView.history(action),
});
imageInsertion = createImageInsertion({
  view,
  getDocument: () => activeNote(),
  // Images go where the caret is in the editor of Edit mode, else into the
  // source.
  getBlockEditor: () => ({
    imageInsertion: (event) => {
      const target = richTarget();
      if (target) {
        // Dropped on the note: where it was dropped.
        if (event?.type === "drop" && event.target?.closest?.("#rich-reader"))
          richEditor.caretAtPoint(event.clientX, event.clientY);
        return (images) => insertImages(target, images);
      }
      return null;
    },
  }),
  api,
  report: toast,
});
trackFormulaSelection();
selectionTools = createSelectionTools({
  content: $("#content"),
  reader: $("#reader"),
  view,
  getDocument: () => activeNote(),
  blocked: () => false,
  report: toast,
  getLinkTargets: (doc) =>
    api?.linkTargets && doc?.fileId ? api.linkTargets(doc.fileId) : [],
  // Read mode formats from the page only when the reader turned it on.
  editable: (doc) =>
    !isDiffDocument(doc) &&
    !doc.preview &&
    (doc.mode === "edit" || (doc.mode === "read" && settings.readingFormat)),
  skipHistory: (doc) => indexView.applies(doc) && doc.mode !== "source",
  render: () => {
    clearTimeout(renderingTimer);
    render(true);
  },
});
indexView = createIndexView({
  api,
  host: $("#content"),
  view,
  getDocument: () => activeNote(),
  rerender: (doc) => {
    if (doc !== active || !indexView.applies(doc)) return;
    clearTimeout(renderingTimer);
    render(true);
  },
  open: (href) => href && run(() => navigateLink(href))(),
  report: toast,
  run,
  setMode: (mode) => setMode(mode),
  openText: (id) =>
    tabs.find((doc) => !doc.generated && doc.fileId === id)?.text ?? null,
  openPathText: (p) =>
    tabs.find(
      (doc) =>
        !doc.generated &&
        doc.path &&
        doc.path.toLowerCase() === String(p).toLowerCase(),
    )?.text ?? null,
  openNote: ({ folderId, name }) => openChildNote(folderId, name),
  openFolder: (folder) => openFolderView(folder),
  newNoteText: (name) =>
    settings.newNoteProperties
      ? templateNote(settings.propertyTemplate, {
          title: name.replace(/\.[^.]+$/, ""),
        })
      : "",
  filesChanged: () => run(refreshLibrary)(),
  readingFormat: () => Boolean(settings.readingFormat),
  // The library tree shown, opened down to the folder.
  revealFolder: async (path) => {
    if (!settings.sidebar) changeSettings({ sidebar: true });
    return revealPath(path);
  },
  // An entry's title edited in the view renames the note (src/library.js).
  renameNote: (args) =>
    syncMovesWithHistory(() => renameTo({ ...args, focus: false })),
  undoRename: () => syncMovesWithHistory(() => undoMove()),
  canUndoRename: () => lastMoveInfo(),
  trashNewPage,
  recreateNewPage,
  unifyNote: (args) => unifyNote(args),
  canUnify: () => Boolean(api?.planUnify),
  foldsChanged: (doc = active, { domUpdated = false } = {}) => {
    if (domUpdated && doc && doc === active && indexView.applies(doc)) {
      doc.indexKey = indexView.key(doc);
      if (previewCache.has(doc.id)) {
        const container = $("#content");
        for (const list of container.querySelectorAll(".ix-list"))
          previewCache.stale(list, () => null);
        const marker = `<!-- ix-fold ${++foldRenderSerial} -->`;
        doc.html = marker;
        doc.htmlPatched = true;
        previewCache.patch(container, doc.id, {
          html: marker,
          bytes: doc.renderBytes,
          data: previewCache.data(doc.id),
        });
      }
    }
    scheduleSession();
    outline.schedule();
    updateOutlineFold();
  },
  outlineChanged: () => {
    if (active && indexView.applies(active))
      updateOutline(active.headings || []);
  },
});
// Edit mode types into the note as drawn (src/rich): the editor writes the
// Markdown back and hands it here as the note's new text, through the
// source pane's own document, so saving, the tab's unsaved mark and the
// session work as for any edit.
richEditor = createRichEditor({
  host: $("#rich"),
  getTheme: () => settings.theme,
  typeMarkdown: () => settings.typeMarkdown,
  comment: () => marks?.startNew(),
  noteMenu: () =>
    propertyActions(active)
      .filter(([, , disabled]) => !disabled)
      .map(([name, fn]) => [name, run(fn)]),
  follow: (href) => run(() => navigateLink(href))(),
  onFocus: () => {
    if (active) active.pane = "preview";
  },
  onText: (doc, text) => {
    if (doc !== active || view.state.doc.toString() === text) return;
    // The threads' places move with the text.
    clearTimeout(richCommentsTimer);
    richCommentsTimer = setTimeout(() => marks?.rendered(), 150);
    const old = view.state.doc.toString();
    let from = 0;
    while (from < old.length && from < text.length && old[from] === text[from])
      from++;
    let end = 0;
    while (
      end < old.length - from &&
      end < text.length - from &&
      old[old.length - 1 - end] === text[text.length - 1 - end]
    )
      end++;
    richPushing = true;
    try {
      view.dispatch({
        changes: {
          from,
          to: old.length - end,
          insert: text.slice(from, text.length - end),
        },
        annotations: Transaction.addToHistory.of(false),
      });
    } finally {
      richPushing = false;
    }
  },
});
// The editor of Edit mode's view when the toolbar, images and the like go
// to it: it is shown, and the source pane is hidden or was not typed into
// last.
function richTarget() {
  return richEditor &&
    richActive() &&
    (!sourcePaneShown() || active?.pane !== "editor")
    ? richEditor.view
    : null;
}
// Edit mode shows the editor for notes (not diffs, nor a proposal shown as
// it would read).
function richActive(doc = activeNote()) {
  return Boolean(
    settings.richEdit &&
    doc &&
    !isStartTab(doc) &&
    doc.mode === "edit" &&
    !isDiffDocument(doc) &&
    !doc.preview &&
    !doc.richBlocked &&
    !proposals?.shown(doc) &&
    // An index file shows its pages, in Edit mode too.
    !indexView?.applies(doc),
  );
}
// Edit mode shows the source pane when asked to (Settings → Editing), when
// the editor is off, and for a note the editor does not take.
function sourcePaneShown(doc = activeNote()) {
  return settings.editSplit || !settings.richEdit || Boolean(doc?.richBlocked);
}
function updateSplit() {
  $("#panes").dataset.split = sourcePaneShown() ? "on" : "off";
}
// The reading position in the pane that shows the note, and going to one:
// the editor in Edit mode keeps its own (src/rich/editor.js).
function paneAnchor() {
  return richActive() ? richEditor.anchor() : visibleAnchor($("#reader"));
}
function goToAnchor(doc, anchor, options = {}) {
  if (richActive(doc)) richEditor.scrollTo(anchor, options.behavior);
  else navigateToAnchor($("#reader"), anchor, options);
}
function showRich(doc) {
  $("#panes").dataset.rich = "on";
  if (doc.headingsText !== doc.text) {
    doc.headings = parseHeadings(doc.text);
    doc.headingsText = doc.text;
  }
  updateOutline(doc.headings);
  updateStatus();
  richEditor.show(doc).then((shown) => {
    // A note the editor would not write back exactly is edited as before
    // (source pane and preview), never rewritten.
    if (!shown) {
      doc.richBlocked = true;
      toast(t("这篇笔记含有编辑器还不能原样保留的写法，已改用源码栏编辑"));
      if (active === doc) {
        updateSplit();
        render(false);
      }
      return;
    }
    if (active !== doc || !richActive(doc)) return;
    scheduleRichTableLayout(true);
    if (currentAnchor?.id === doc.id) richEditor.scrollTo(currentAnchor.anchor);
    marks?.rendered();
  });
}
function editorAnchor() {
  if (view.scrollDOM.scrollTop < 2) return { from: 0, top: true };
  const r = view.contentDOM.getBoundingClientRect(),
    host = view.scrollDOM.getBoundingClientRect();
  const pos = view.posAtCoords(
    { x: Math.max(host.left + 48, r.left + 6), y: host.top + 32 },
    false,
  );
  return {
    from: pos ?? view.lineBlockAtHeight(view.scrollDOM.scrollTop + 32).from,
    y: 32,
  };
}
function capture() {
  const doc = activeNote();
  if (!doc) return;
  doc.state = view.state;
  doc.anchor =
    doc.mode === "source" ||
    (doc.mode === "edit" && doc.pane === "editor" && sourcePaneShown())
      ? editorAnchor()
      : paneAnchor();
  // The editor of Edit mode shows no folds, and the reading view then
  // still holds the note read before: this note's folds stay as they were.
  if (richActive()) return;
  // Sections folded, plus index-view folds maintained on doc.folds.
  const preservedIx = indexView.applies(doc)
    ? (doc.folds || []).filter(
        (k) => k.startsWith("ix:") || k.startsWith("+ix:"),
      )
    : [];
  doc.folds = [...$("#content").querySelectorAll(".note-section.collapsed")]
    .map((el) => el.dataset.foldKey)
    .concat(preservedIx);
  doc.details = [...$("#content").querySelectorAll("details")]
    .map((el, i) => (el.open && !el.hasAttribute("data-fold-closing") ? i : -1))
    .filter((i) => i >= 0);
}
function restore(
  doc,
  anchor = doc.anchor,
  { expand = false, select = false, behavior = "instant" } = {},
) {
  if (doc !== active) return;
  restoring = true;
  currentAnchor = { id: doc.id, anchor };
  if (doc.mode !== "source") goToAnchor(doc, anchor, { expand, behavior });
  if (doc.mode !== "read") {
    const from = Math.min(anchor.from || 0, view.state.doc.length);
    view.dispatch({
      ...(select ? { selection: { anchor: from } } : {}),
      effects: EditorView.scrollIntoView(from, {
        y: "start",
        yMargin: anchor.top ? 0 : 32,
      }),
    });
    // Entering Edit mode puts the caret where the note was being read.
    if (select && richActive(doc) && richEditor.doc === doc)
      richEditor.caretAt(anchor.from || 0);
  }
  requestAnimationFrame(() => {
    restoring = false;
    updateStatus();
  });
}
function navigationSnapshot() {
  const doc = activeNote();
  if (!doc) return null;
  if (pendingLocation?.id === doc.id)
    return { id: doc.id, anchor: { ...pendingLocation.anchor } };
  capture();
  return { id: doc.id, anchor: { ...doc.anchor } };
}
function restoreSoon(doc, anchor, options = {}) {
  const version = ++locationVersion;
  doc.anchor = { ...anchor };
  pendingLocation = { id: doc.id, anchor: { ...anchor } };
  requestAnimationFrame(() => {
    if (active !== doc || version !== locationVersion) return;
    pendingLocation = null;
    restore(doc, anchor, options);
  });
}
function updateHistoryButtons() {
  historyControls.hidden = !settings.showHistoryButtons;
  const doc = activeNote();
  for (const [id, direction] of [
    ["history-back", -1],
    ["history-forward", 1],
  ])
    $("#" + id).disabled =
      !doc ||
      !readingHistory.can(
        direction,
        doc.id,
        settings.navigationScope === "current",
      );
}
function travelHistory(direction) {
  const current = activeNote();
  if (!current || $("dialog[open]")) return;
  closeColorPicker();
  const destination = readingHistory.go(
    direction,
    navigationSnapshot(),
    settings.navigationScope === "current",
  );
  if (!destination) return;
  const doc = tabs.find((t) => t.id === destination.id);
  if (!doc) return;
  replayingHistory = true;
  try {
    tabBar.reveal(doc);
    activateTab(doc);
    updateTabs();
    restoreSoon(
      doc,
      {
        ...destination.anchor,
        from: Math.min(destination.anchor.from || 0, doc.text.length),
      },
      { expand: true },
    );
  } finally {
    replayingHistory = false;
  }
  updateHistoryButtons();
  scheduleSession();
}
$("#history-back").onclick = () => travelHistory(-1);
$("#history-forward").onclick = () => travelHistory(1);
let lastNavigationInput = null;
function hardwareNavigation(direction, source) {
  const now = performance.now();
  // Some drivers deliver both an OS browser command and a mouse button event.
  if (
    lastNavigationInput?.direction === direction &&
    lastNavigationInput.source !== source &&
    now - lastNavigationInput.time < 150
  )
    return;
  lastNavigationInput = { direction, source, time: now };
  travelHistory(direction);
}
for (const name of ["mousedown", "mouseup", "auxclick"])
  document.addEventListener(
    name,
    (event) => {
      if (![3, 4].includes(event.button)) return;
      event.preventDefault();
      event.stopPropagation();
      if (name === "mouseup")
        hardwareNavigation(event.button === 3 ? -1 : 1, "mouse");
    },
    true,
  );
document.addEventListener(
  "keydown",
  (event) => {
    const direction =
      event.key === "BrowserBack" || (event.altKey && event.key === "ArrowLeft")
        ? -1
        : event.key === "BrowserForward" ||
            (event.altKey && event.key === "ArrowRight")
          ? 1
          : 0;
    if (
      !direction ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      $("dialog[open]") ||
      (direction === -1 && event.altKey && leavesFolderFocus(event))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key.startsWith("Browser")) hardwareNavigation(direction, "key");
    else travelHistory(direction);
  },
  true,
);

// A note of the library tree as the link preview shows it: an open tab's
// unsaved draft, else what is on disk. Opens nothing.
async function previewTreeNote(folderId, name) {
  const file = await api.previewChild(folderId, name);
  const existing = tabs.find(
    (tab) => tab.fileId === file.id || tab.path === file.path,
  );
  if (existing && dirty(existing)) return { ...existing, draft: true };
  const latest =
    typeof file.text === "string"
      ? file
      : { ...file, ...(await api.read(file.id)) };
  return { ...latest, fileId: file.id };
}
function activateTab(doc, { revealGroup = true } = {}) {
  if (active === doc) {
    if (revealGroup) {
      tabBar.reveal(doc);
      updateTabs();
      scheduleSession();
    }
    return;
  }
  selectionTools?.hide();
  closeColorPicker();
  linkPreview.hide();
  dismissMenus();
  proposals?.leave();
  marks?.close();
  clearTimeout(renderingTimer);
  const origin = navigationSnapshot();
  if (isStartTab(doc)) {
    if (origin) readingHistory.update(origin);
    active = doc;
    currentAnchor = null;
    pendingLocation = null;
    locationVersion++;
    breadcrumbEpoch++;
    breadcrumb?.clear();
    previewCache.clear();
    outline.clear();
    outlineSignature = "";
    $("#conflict").hidden = true;
    $("main").dataset.empty = "true";
    $("#home").hidden = false;
    if (findBar.isOpen) findBar.close();
    updateTabs();
    updateModes();
    showConflict();
    proposals?.paint();
    updateHistoryButtons();
    scheduleSession();
    run(showRecent)();
    showContents();
    return;
  }
  active = doc;
  lastActiveNote = doc;
  if (revealGroup) tabBar.reveal(doc);
  $("main").dataset.empty = "false";
  $("#home").hidden = true;
  setEditorState(doc.state || stateFor(doc));
  $("#panes").dataset.mode = doc.mode;
  updateSplit();
  render(false);
  updateTabs();
  updateModes();
  showConflict();
  proposals?.paint();
  restoreSoon(doc, doc.anchor);
  if (!replayingHistory)
    readingHistory.visit({ id: doc.id, anchor: doc.anchor }, origin);
  updateHistoryButtons();
  scheduleSession();
  run(() => checkDisk(doc))();
  if (settings.sidebar) run(followCurrentFolder)();
  updateBreadcrumb();
}
// `now`: the caret is placed at once rather than after the next frame (a new
// note, typed into right away), so nothing comes later to move it.
function setMode(mode, { anchor: destination, now = false } = {}) {
  const doc = activeNote();
  if (!doc || doc.mode === mode) return;
  if (doc.generated && mode === "source") {
    toast(t("自动生成的目录为只读视图"));
    return;
  }
  // Leaving a proposal's preview: back where the note was read before it.
  const back = proposals?.leave();
  selectionTools?.hide();
  closeColorPicker();
  linkPreview.hide();
  breadcrumb?.closeMenu();
  clearTimeout(renderingTimer);
  capture();
  const anchor = destination || back || doc.anchor;
  doc.anchor = anchor;
  doc.mode = mode;
  $("#panes").dataset.mode = mode;
  render(false);
  updateModes();
  // The reader changes width with the source pane: land it before the first
  // frame, so the note and the scrollbar don't show the old position first.
  if (mode !== "source") goToAnchor(doc, anchor, { expand: true });
  const land = () => {
    if (active === doc && doc.mode === mode)
      restore(doc, anchor, { expand: true, select: mode !== "read" });
  };
  if (now) land();
  else requestAnimationFrame(land);
  scheduleSession();
}
// A new note opens in Edit mode with the caret and the focus in it before
// this returns: keys typed right after Ctrl+N go into the note, below its
// properties, instead of to what had the focus or onto the properties.
function editNewNote(doc) {
  setMode("edit", { now: true });
  if (!richActive()) view.focus();
  else if (richEditor.doc === doc) richEditor.focus();
  // The editor still reading the note in (formulas loading).
  else
    requestAnimationFrame(() => {
      if (active === doc && richActive() && richEditor.doc === doc)
        richEditor.focus();
    });
}
function render(preserve) {
  editsPendingSince = null;
  const doc = activeNote();
  if (!doc) return;
  // Which note is shown (an index shown again reads its pages anew).
  indexView.shown(doc);
  if (richActive(doc)) return showRich(doc);
  $("#panes").dataset.rich = "off";
  const host = $("#reader");
  // The reading position, measured before the page changes: not when only
  // blocks below it change (incremental-render.js tells, `before`).
  let anchor = null;
  const keep =
    preserve && doc.mode !== "source"
      ? (first) => {
          if (
            !anchor &&
            !(
              first?.isConnected &&
              first.getBoundingClientRect().top >
                host.getBoundingClientRect().top + 48
            )
          )
            anchor = visibleAnchor(host);
        }
      : () => {};
  let fragment = null,
    result = null;
  // A proposal under preview shows the note as it would read (proposals.js).
  const shown = proposals?.shown(doc),
    text = shown?.text ?? doc.text;
  const container = $("#content");
  // An index file: its list shown as the folder's pages (not patched in
  // place; rendered again when the text or what the view shows changes).
  const managed = !shown && indexView.applies(doc);
  $("#panes").dataset.indexView = managed ? "on" : "off";
  // The note shown, edited: only the blocks the edit touched, when that can
  // be done (incremental-render.js). A note changed in place no longer has
  // its whole HTML, so it is rendered again once the cache has let it go.
  const patch =
    !managed &&
    doc.htmlText !== text &&
    !shown &&
    incremental.update(doc, text, container, {
      interactiveTasks: true,
      before: keep,
    });
  if (patch) {
    doc.html = patch.html;
    doc.headings = patch.headings;
    doc.htmlText = text;
    doc.htmlPatched = true;
    doc.renderBytes = patch.bytes;
    doc.formulaCount = patch.formulaCount;
    updateOutline(doc.headings);
  } else if (
    doc.htmlText !== text ||
    (doc.htmlPatched && !previewCache.has(doc.id)) ||
    (managed &&
      (doc.indexKey !== indexView.key(doc) || !previewCache.has(doc.id)))
  ) {
    doc.indexKey = managed ? indexView.key(doc) : null;
    result = managed
      ? indexView.render(doc)
      : renderDocument(shown ? { ...doc, ...shown } : doc, {
          deferMath: true,
          interactiveTasks: true,
          blocks: !shown,
        });
    doc.html = result.html;
    doc.headings = result.headings;
    doc.htmlText = text;
    doc.htmlPatched = false;
    doc.hydrate = result.hydrate;
    doc.renderBytes = result.bytes;
    doc.formulaCount = result.formulaCount;
    fragment = result.fragment;
  }
  if (!patch) keep();
  if (result) finishAllFoldMotions();
  const changed = previewCache.update(container, doc.id, doc.html, fragment, {
    hydrate: doc.hydrate,
    bytes: doc.renderBytes,
  });
  if (result && !managed)
    incremental.remember(doc, text, result, container, changed);
  if (
    (patch || result) &&
    !shown &&
    !managed &&
    globalThis.__folioIncremental?.verify
  )
    incremental.verify(
      doc,
      container,
      renderDocument(doc, { deferMath: true, interactiveTasks: true }),
      patch ? "incremental" : "full",
    );
  doc.previewText = text;
  doc.pending = null;
  doc.partial = false;
  // E.g. highlight.js arriving re-renders code blocks under an open preview.
  linkPreview.release();
  if (changed) {
    for (const el of container.querySelectorAll(".note-section"))
      if (doc.folds.includes(el.dataset.foldKey)) {
        setSectionCollapsed(el, true);
      }
    if (doc.details) {
      [...container.querySelectorAll("details")].forEach((el, i) => {
        el.open = doc.details.includes(i);
      });
    } else {
      doc.details = [...container.querySelectorAll("details")]
        .map((el, i) => (el.open ? i : -1))
        .filter((i) => i >= 0);
    }
    updateOutline(doc.headings || []);
  }
  if (anchor) restoreAnchor(host, anchor);
  updateStatus();
  renderDiagrams(container, settings.theme, () => {
    if (currentAnchor?.id === active?.id)
      restoreAnchor(host, currentAnchor.anchor);
  });
  scheduleTableLayout();
  // An edit that changed no anchor or link leaves the backlinks as they are.
  if (!patch?.quiet) backlinks?.refresh();
  proposals?.rendered();
  marks?.rendered();
  proposals?.paint();
  updateOutlineFold();
}
let outlineSignature = "";
function updateOutline(headings) {
  // An index file shown as its pages: its level-one entries too.
  const entries =
    active && !proposals?.shown(active) && indexView.applies(active)
      ? indexView.outlineEntries()
      : null;
  const items = outlineItems(headings, entries);
  const signature = JSON.stringify([
    active?.id ?? null,
    items.map(({ kind, label, id, key, line, depth }) => [
      kind,
      label,
      id,
      key,
      line,
      depth,
    ]),
  ]);
  if (outlineSignature === signature) {
    // The same entries: their places in the text may have moved.
    outline.move(items);
    updateOutlineFold();
    return;
  }
  outlineSignature = signature;
  outline.build(items);
  backlinks?.decorateOutline();
  updateOutlineFold();
  // Math in headings renders as TeX until KaTeX loads; then redraw this outline.
  if (!mathReady() && headings.some((h) => mayContainMath(h.label)))
    loadMath().then(() => {
      if (outlineSignature !== signature) return;
      outlineSignature = "";
      updateOutline(headings);
    });
}
const MAX_FOLD_NEXT_ROWS = 300;
function sectionDepth(el) {
  let d = 1;
  for (
    let p = el.parentElement?.closest(".note-section");
    p;
    p = p.parentElement?.closest(".note-section")
  )
    d++;
  return d;
}
function extremeVisibleSections(container, selector, pickMin) {
  const matches = [...container.querySelectorAll(selector)].filter(
    (el) => !el.parentElement.closest(".note-section.collapsed"),
  );
  if (!matches.length) return null;
  let targetDepth = pickMin ? Infinity : 0;
  const depths = matches.map((el) => {
    const d = sectionDepth(el);
    if (pickMin ? d < targetDepth : d > targetDepth) targetDepth = d;
    return d;
  });
  return {
    depth: targetDepth,
    sections: matches.filter((_, i) => depths[i] === targetDepth),
  };
}
const shallowestCollapsedSections = (container) =>
  extremeVisibleSections(container, ".note-section.collapsed", true);
const deepestOpenSections = (container) =>
  extremeVisibleSections(container, ".note-section:not(.collapsed)", false);
function countVisibleInnerSections(body) {
  let count = 0;
  for (const child of body.children) {
    if (!child.classList.contains("note-section")) continue;
    count += 1;
    if (!child.classList.contains("collapsed")) {
      const inner = child.querySelector(":scope > .section-body");
      if (inner) count += countVisibleInnerSections(inner);
    }
  }
  return count;
}
function noteFoldState() {
  const doc = activeNote();
  if (
    !doc ||
    indexView.applies(doc) ||
    isDiffDocument(doc) ||
    doc.preview ||
    proposals?.shown(doc) ||
    doc.mode !== "read"
  )
    return {
      foldable: false,
      canExpand: false,
      canCollapse: false,
      tooLargeCount: null,
    };
  const container = $("#content");
  if (!container?.querySelector(".note-section"))
    return {
      foldable: false,
      canExpand: false,
      canCollapse: false,
      tooLargeCount: null,
    };
  const group = shallowestCollapsedSections(container);
  const canCollapse = Boolean(deepestOpenSections(container));
  if (!group)
    return {
      foldable: true,
      canExpand: false,
      canCollapse,
      tooLargeCount: null,
    };
  let revealed = 0;
  for (const sec of group.sections) {
    const body = sec.querySelector(":scope > .section-body");
    if (body) revealed += countVisibleInnerSections(body);
  }
  if (revealed > MAX_FOLD_NEXT_ROWS)
    return {
      foldable: true,
      canExpand: false,
      canCollapse,
      tooLargeCount: revealed,
    };
  return {
    foldable: true,
    canExpand: true,
    canCollapse,
    tooLargeCount: null,
  };
}
function currentFoldState() {
  if (indexView.applies(active)) return indexView.foldState(active);
  return noteFoldState();
}
function updateOutlineFold() {
  const expandBtn = $("#outline-expand");
  const collapseBtn = $("#outline-collapse");
  if (!expandBtn || !collapseBtn) return;
  const st = currentFoldState();
  const isIndex = indexView.applies(active);
  expandBtn.disabled = !st.foldable || !st.canExpand;
  expandBtn.title = st.tooLargeCount
    ? isIndex
      ? t("展开一层（下一层有 {count} 项，请到子目录里展开）", {
          count: st.tooLargeCount,
        })
      : t("展开一层（下一层有 {count} 项，请分别展开）", {
          count: st.tooLargeCount,
        })
    : t("展开一层（Alt+Shift+]）");
  collapseBtn.disabled = !st.foldable || !st.canCollapse;
  collapseBtn.title = t("折叠一层（Alt+Shift+[，Shift+点击全部折叠）");
}
function foldActive(action = "expand") {
  const st = currentFoldState();
  if (!st.foldable) return false;
  if (action === "expand" && !st.canExpand) return false;
  if ((action === "collapse" || action === "collapseAll") && !st.canCollapse)
    return false;
  if (indexView.applies(active)) {
    if (action === "expand") run(() => indexView.expandOneLevel())();
    else if (action === "collapseAll") indexView.collapseLevel1();
    else indexView.collapseOneLevel();
    updateOutlineFold();
    return true;
  }
  const container = $("#content");
  const reader = $("#reader");
  const allSections = [...container.querySelectorAll(".note-section")];
  if (!allSections.length) return false;
  finishAllFoldMotions();
  let targets = null;
  let collapsed = false;
  if (action === "expand") {
    const group = shallowestCollapsedSections(container);
    if (!group) return false;
    targets = group.sections;
    collapsed = false;
  } else if (action === "collapseAll") {
    targets = allSections;
    collapsed = true;
  } else {
    const group = deepestOpenSections(container);
    if (!group) return false;
    targets = group.sections;
    collapsed = true;
  }
  const topSections = [
    ...container.querySelectorAll("#content > .note-section"),
  ];
  const anchorPool = action === "collapseAll" ? topSections : targets;
  const wasAtTop = !reader || reader.scrollTop <= 2;
  const rRect = reader?.getBoundingClientRect();
  const anchorSection =
    reader && !wasAtTop
      ? anchorPool.find(
          (el) => el.getBoundingClientRect().bottom > rRect.top + 8,
        ) ||
        topSections.find(
          (el) => el.getBoundingClientRect().bottom > rRect.top + 8,
        ) ||
        anchorPool[0] ||
        topSections[0]
      : null;
  const beforeTop = anchorSection
    ? anchorSection.getBoundingClientRect().top - rRect.top
    : 0;
  const wantTop = anchorSection
    ? beforeTop < 12
      ? 16
      : Math.min(beforeTop, Math.max(16, reader.clientHeight - 48))
    : null;
  const animate = shouldAnimateFold({
    reducedMotion: prefersReducedMotion(),
    count: targets.length,
    reason: "user",
  });
  const targetSet = new Set(targets);
  const topTargets = targets.filter((el) => {
    let p = el.parentElement?.closest(".note-section");
    while (p) {
      if (targetSet.has(p)) return false;
      p = p.parentElement?.closest(".note-section");
    }
    return true;
  });
  if (!animate) {
    for (const el of targets) setSectionCollapsed(el, collapsed);
    if (reader) {
      if (wasAtTop) reader.scrollTop = 0;
      else if (anchorSection) {
        const afterTop = anchorSection.getBoundingClientRect().top - rRect.top;
        reader.scrollTop += afterTop - wantTop;
      }
    }
  } else {
    const topSet = new Set(topTargets);
    for (const el of targets)
      if (!topSet.has(el)) setSectionCollapsed(el, collapsed);
    const ordered =
      anchorSection && topSet.has(anchorSection)
        ? [anchorSection, ...topTargets.filter((el) => el !== anchorSection)]
        : topTargets;
    let pinned = false;
    for (const el of ordered) {
      const usePin = !pinned;
      const started = setSectionCollapsed(el, collapsed, {
        animate: true,
        count: targets.length,
        scroller: usePin ? reader : null,
        anchor: usePin
          ? anchorSection?.firstElementChild ||
            anchorSection ||
            el.firstElementChild
          : null,
        anchorTop: usePin ? wantTop : null,
        anchorMode: usePin && wasAtTop ? "top0" : "pin",
        onDone: usePin ? () => outline.schedule() : null,
      });
      if (started && usePin) pinned = true;
    }
  }
  capture();
  scheduleSession();
  outline.schedule();
  updateOutlineFold();
  return true;
}
$("#outline-expand").onclick = () => foldActive("expand");
$("#outline-collapse").onclick = (e) =>
  foldActive(e.shiftKey ? "collapseAll" : "collapse");
function updateTabs() {
  // What the tab bar shows: a save or a reload clears the mark, and the next
  // edit must draw it again.
  for (const doc of tabs) doc.tabDirty = dirty(doc);
  tabBar.update();
}
function updateModes() {
  const doc = activeNote();
  const hasNote = Boolean(doc);
  $(".modes").hidden = !hasNote;
  $("#save").hidden = !hasNote;
  $("#save").disabled = !hasNote;
  $("#app-menu-toggle").hidden = !hasNote;
  $("#app-menu-toggle").disabled = !hasNote;
  for (const b of document.querySelectorAll("[data-mode]"))
    if (b.tagName === "BUTTON")
      b.setAttribute(
        "aria-pressed",
        String(hasNote && b.dataset.mode === doc.mode),
      );
  updateStatus();
  updateOutlineFold();
}
function updateStatus() {
  const doc = activeNote();
  if (!doc) {
    for (const id of ["status", "editor-position"])
      $("#" + id).textContent = "";
    document.title = isStartTab(active)
      ? active.name + " — Marklore"
      : "Marklore";
    return;
  }
  setText(
    "#status",
    dirty(doc) ? t("● 未保存") : doc.fileId ? t("已保存") : t("本地草稿"),
  );
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  setText(
    "#editor-position",
    t("行 {line} / {lines}", {
      line: line.number,
      lines: view.state.doc.lines,
    }),
  );
  const title = (dirty(doc) ? "● " : "") + doc.name + " — Marklore";
  if (document.title !== title) document.title = title;
}
function setText(selector, text) {
  const node = $(selector);
  if (node.textContent !== text) node.textContent = text;
}
function showHome() {
  clearTimeout(renderingTimer);
  linkPreview.hide();
  active = null;
  lastActiveNote = null;
  currentAnchor = null;
  pendingLocation = null;
  locationVersion++;
  updateHistoryButtons();
  setEditorState(stateFor(docFrom()));
  $("#content").replaceChildren();
  breadcrumbEpoch++;
  breadcrumb?.clear();
  previewCache.clear();
  outline.clear();
  outlineSignature = "";
  $("#conflict").hidden = true;
  $("main").dataset.empty = "true";
  $("#home").hidden = false;
  if (findBar.isOpen) findBar.close();
  updateTabs();
  updateModes();
  run(showRecent)();
  showContents();
}
// The start page lists recently opened notes (the jump list mirrors them).
// With a library open, the start page lists its contents; recent notes
// shrink to a few above them.
function startOpenOptions(background = false) {
  const origin = isStartTab(active) ? active : null;
  if (!origin) return {};
  return background
    ? { activate: false, insertAfter: origin }
    : { activate: true, replaceStart: origin };
}
function finishBackgroundOpen(doc, opts) {
  if (doc && opts?.activate === false) {
    updateTabs();
    scheduleSession();
  }
}
let startContents = null;
function showContents() {
  const library = roots.length > 0 && Boolean(api?.folderIndexText);
  $("#home").classList.toggle("with-library", library);
  $(".start-contents").hidden = !library;
  startContents ??= createStartContents({
    api,
    host: $("#start-contents"),
    open: {
      note: (folderId, name, { background = false } = {}) =>
        run(() =>
          openChildNote(folderId, name, startOpenOptions(background)),
        )(),
      path: (path, { background = false } = {}) =>
        run(async () => {
          const opts = startOpenOptions(background);
          const file = await api.openFromLibrary(path);
          const doc = add(file, opts);
          finishBackgroundOpen(doc, opts);
        })(),
      folder: (folder, { background = false } = {}) =>
        run(() => openFolderView(folder, startOpenOptions(background)))(),
    },
    report: toast,
  });
  if (library) startContents.render(roots);
  else startContents.clear();
}
async function showRecent() {
  const section = $(".start-recent");
  if (!api?.recentFiles) return;
  const items = (await api.recentFiles()).slice(0, roots.length ? 4 : 8);
  $("#recent-list").replaceChildren(
    ...items.map((item) => {
      const entry = document.createElement("li"),
        button = document.createElement("button"),
        name = document.createElement("span"),
        folder = document.createElement("span");
      button.type = "button";
      button.className = "recent-item";
      button.title = item.path;
      name.className = "recent-name";
      name.textContent = item.name;
      folder.className = "recent-folder";
      folder.textContent = item.folder;
      button.append(name, folder);
      const openItem = (background) =>
        run(async () => {
          const opts = startOpenOptions(background);
          const file = await api.openRecent(item.path);
          const doc = add(file, opts);
          finishBackgroundOpen(doc, opts);
        })();
      button.onclick = (event) =>
        openItem(Boolean(event.ctrlKey || event.metaKey));
      button.onmousedown = (event) => {
        if (event.button === 1) event.preventDefault();
      };
      button.onauxclick = (event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        openItem(true);
      };
      entry.append(button);
      return entry;
    }),
  );
  section.hidden = !items.length;
}
$("#recent-clear").onclick = run(async () => {
  await api.clearRecent();
  await showRecent();
});
async function closeTab(doc) {
  if (!doc || doc.closing) return;
  if (doc.saving) {
    toast(t("正在保存，请保存完成后再关闭。"));
    return;
  }
  doc.closing = true;
  try {
    if (dirty(doc)) {
      $("#confirm-title").textContent = t("保存修改？");
      $("#confirm-detail").textContent = doc.name;
      const modal = $("#confirm");
      modal.showModal();
      const choice = await new Promise((resolve) =>
        modal.addEventListener("close", () => resolve(modal.returnValue), {
          once: true,
        }),
      );
      if (choice === "cancel" || !choice) return;
      if (choice === "save") {
        if (!(await save(false, doc))) return;
        // The editor remains usable during disk I/O; only the captured snapshot was saved.
        if (dirty(doc)) {
          toast(t("保存期间有新的修改，已保留标签页，请再次保存或确认关闭。"));
          return;
        }
      }
    }
    const index = tabs.indexOf(doc);
    if (index < 0) return;
    doc.preview = null;
    if (doc === active) {
      if (!isStartTab(doc)) capture();
      active = null;
    }
    if (doc === lastActiveNote) lastActiveNote = null;
    tabs.splice(index, 1);
    readingHistory.remove(doc.id);
    updateHistoryButtons();
    previewCache.release(doc.id);
    if (collapseIfOnlyStart(tabs)) {
      active = null;
      lastActiveNote = null;
      showHome();
    } else if (!active) {
      const next = tabs[Math.min(index, tabs.length - 1)];
      if (next) activateTab(next);
      else showHome();
    }
    updateTabs();
    scheduleSession();
  } finally {
    doc.closing = false;
  }
}
async function closeOtherTabs(doc) {
  for (const target of [...tabs])
    if (target !== doc && tabs.includes(target)) await closeTab(target);
}
async function closeTabsToRight(doc) {
  const index = tabs.indexOf(doc);
  if (index < 0) return;
  for (const target of tabs.slice(index + 1))
    if (tabs.includes(target)) await closeTab(target);
}
const preserveHistoryDocs = new WeakSet();
async function syncMovesWithHistory(fn) {
  const clean = tabs.filter((d) => d.fileId && !dirty(d));
  for (const d of clean) preserveHistoryDocs.add(d);
  try {
    const res = await fn();
    await Promise.all(
      clean
        .filter((d) => tabs.includes(d) && d.fileId && !dirty(d))
        .map((d) => checkDisk(d)),
    );
    return res;
  } finally {
    for (const d of clean) preserveHistoryDocs.delete(d);
  }
}
async function trashNewPage({ folderId, name, initialText, fileId, path }) {
  if (!folderId || !name) return { trashed: false };
  const norm = (s) =>
    String(s ?? "")
      .replace(/\r\n/g, "\n")
      .trimEnd();
  let childPath = path || null;
  let childId = fileId || null;
  let diskText = null;
  if (api?.previewChild) {
    const info = await api.previewChild(folderId, name).catch(() => null);
    if (!info) return { trashed: false, missing: true };
    childId ||= info.id || null;
    childPath ||= info.path || null;
    if (typeof info.text === "string") diskText = info.text;
    else if (childId && api?.read) {
      const readRes = await api.read(childId).catch(() => null);
      if (readRes && typeof readRes.text === "string") diskText = readRes.text;
    }
  }
  const open = tabs.find(
    (doc) =>
      !doc.generated &&
      ((childId && doc.fileId === childId) ||
        (childPath && doc.path && samePath(doc.path, childPath))),
  );
  if (open && (dirty(open) || norm(open.text) !== norm(initialText)))
    return { trashed: false, modified: true };
  if (diskText != null && norm(diskText) !== norm(initialText))
    return { trashed: false, modified: true };
  if (!api?.trashEntry) return { trashed: false };
  const res = await api.trashEntry(folderId, name, { unlist: false });
  const trashedPath = res?.path || childPath;
  for (const doc of [...tabs])
    if (
      doc !== active &&
      !dirty(doc) &&
      ((trashedPath && doc.path && samePath(doc.path, trashedPath)) ||
        (childId && doc.fileId === childId))
    )
      await closeTab(doc);
  return { trashed: true, path: trashedPath };
}
async function recreateNewPage({ folderId, name, initialText }) {
  if (!folderId || !name || !api?.createEntry) return { created: false };
  if (api?.previewChild) {
    const exists = await api.previewChild(folderId, name).catch(() => null);
    if (exists) return { created: false, exists: true };
  }
  const made = await api.createEntry(folderId, name, "note", initialText, {
    list: false,
  });
  return { created: true, made };
}
const { save, checkDisk, showConflict } = createDocumentSync({
  api,
  tabs,
  getActive: () => activeNote(),
  getRoots: () => roots,
  dirty,
  run,
  report: toast,
  conflictBar: $("#conflict"),
  capture,
  redisplay: (doc) => {
    setEditorState(stateFor(doc));
    render(false);
    restore(doc);
  },
  applyDisk: (doc, file, prevText) => {
    if (!preserveHistoryDocs.has(doc)) return false;
    const current = doc === active;
    if (!current && !doc.state) return false;
    doc.text = prevText;
    replaceDraft(doc, file.text, { history: false });
    doc.base = file.text;
    if (current) {
      clearTimeout(renderingTimer);
      render(false);
      restore(doc);
    }
    updateTabs();
    updateStatus();
    return true;
  },
  updateStatus,
  updateTabs,
  changed: scheduleSession,
  beforeSave: (doc) => {
    if (!settings.stampModified || !dirty(doc) || isDiffDocument(doc)) return;
    const text = restampNote(doc.text, doc.base);
    if (text !== doc.text)
      changeFront(doc, splitFront(text).yaml, { history: false });
  },
  // A note saved with a new leading heading is renamed after it.
  saved: (doc, before, text) => {
    nameSaved(doc, before, text);
    scheduleBreadcrumb();
  },
});
function jump(from, { record = true } = {}) {
  if (!active) return;
  const origin = navigationSnapshot();
  const anchor = { from, y: 32 };
  restoreSoon(active, anchor, {
    expand: true,
    select: true,
    behavior: navigationMotion(),
  });
  if (record) readingHistory.visit({ id: active.id, anchor }, origin);
  updateHistoryButtons();
  scheduleSession();
}
function navigationMotion() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "instant"
    : "smooth";
}
async function navigateLink(href, source = active) {
  const origin = navigationSnapshot();
  source ||= active;
  // Capture the initiating context before asynchronous file access or tab switches.
  const parent = source?.opener || source;
  const opener = { id: parent?.id, groupId: parent?.groupId };
  const { target, anchor } = splitLink(href);
  if (/^https?:\/\//i.test(href)) {
    if (api && source.fileId) await api.link(source.fileId, href);
    else toast(t("请在桌面版已打开的笔记中使用外部链接"));
    return;
  }
  if (target) {
    if (!api) return toast(t("请在桌面版打开文件链接"));
    if (!source.fileId) return toast(t("请先保存当前笔记"));
    const file = await api.link(source.fileId, target);
    if (!file) return;
    if (!add(file, { opener })) return;
  } else if (source !== active) {
    const existing = tabs.find(
      (t) =>
        t.id === source.id || (source.fileId && t.fileId === source.fileId),
    );
    if (existing) activateTab(existing);
    else if (
      !add(
        {
          id: source.fileId,
          path: source.path,
          name: source.name,
          text: source.text,
          version: source.version,
        },
        { opener },
      )
    )
      return;
  }
  if (!anchor) return;
  const line = anchor.match(/^L(\d+)(?:C(\d+))?$/i);
  if (line) {
    const n = Math.max(1, Math.min(Number(line[1]), view.state.doc.lines)),
      l = view.state.doc.line(n);
    jump(Math.min(l.to, l.from + Math.max(0, Number(line[2] || 1) - 1)), {
      record: active.id === origin?.id,
    });
    if (active.id !== origin?.id)
      readingHistory.update({ id: active.id, anchor: active.anchor });
    updateHistoryButtons();
    return;
  }
  if (richActive()) {
    // The reading view is not this note's in Edit mode: the heading, or an
    // anchor written in the note, is found in its text.
    const heading = parseHeadings(active.text).find((h) => h.id === anchor);
    const written = heading
      ? null
      : new RegExp(
          `<[a-z][^>]*\\sid=(["']?)${anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1[\\s>]`,
          "i",
        ).exec(active.text);
    if (heading || written) jump(heading ? heading.from : written.index);
    else toast(t("没有找到锚点：{anchor}", { anchor }));
    return;
  }
  const el = $("#content").querySelector("#" + CSS.escape(anchor));
  if (el) {
    unfold(el);
    const from = Number(
      el.dataset.from ?? el.closest("[data-from]")?.dataset.from ?? 0,
    );
    const destination = { from, y: 32, targetId: anchor };
    restoreSoon(active, destination, {
      expand: true,
      behavior: navigationMotion(),
    });
    if (active.id !== origin?.id)
      readingHistory.update({ id: active.id, anchor: destination });
    else readingHistory.visit({ id: active.id, anchor: destination }, origin);
    updateHistoryButtons();
    scheduleSession();
  } else toast(t("没有找到锚点：{anchor}", { anchor }));
}
linkHere = createLinkHere({
  content: $("#content"),
  view,
  getActive: () => activeNote(),
  render: () => {
    clearTimeout(renderingTimer);
    render(true);
  },
  report: toast,
  copyText: (text) =>
    api?.copyText ? api.copyText(text) : navigator.clipboard.writeText(text),
});
backlinks = createBacklinks({
  api,
  content: $("#content"),
  reader: $("#reader"),
  outline: $("#outline"),
  getActive: () => activeNote(),
  getHeadings: () => activeNote()?.headings || [],
  getSettings: () => settings,
  // In Edit mode the reading view holds another note, or an older text.
  shown: () => !richActive(),
  navigate: (href) => navigateLink(href),
  run,
});
const linkPreview = createLinkPreview({
  host: $("#content"),
  report: toast,
  getZoom: () => settings.previewZoom,
  // Settings → Navigation & scrolling → Link preview.
  getMode: () => settings.linkPreview,
  saveZoom: (value) => {
    settings.previewZoom = value;
    scheduleSession();
  },
  navigate: navigateLink,
  load: async (href) => {
    const source = active,
      { target } = splitLink(href);
    const opener = { id: source?.id, groupId: source?.groupId };
    if (!target) return { ...source, draft: dirty(source) };
    if (!api?.preview) throw Error(t("请在桌面版中预览本地文件"));
    if (!source?.fileId) throw Error(t("请先保存当前笔记以确定相对路径"));
    const file = await api.preview(source.fileId, target);
    const existing = tabs.find(
      (t) => t.fileId === file.id || t.path === file.path,
    );
    if (existing) {
      if (dirty(existing)) return { ...existing, draft: true, opener };
      // Clean tabs may be stale while inactive: preview reads the latest disk bytes.
      const latest = await api.read(file.id);
      return { ...file, ...latest, fileId: file.id, opener };
    }
    const latest =
      typeof file.text === "string"
        ? file
        : { ...file, ...(await api.read(file.id)) };
    return { ...latest, fileId: file.id, opener };
  },
});
// Ctrl held on a note of the library tree: its preview beside the sidebar.
linkPreview.attach({
  host: $("#tree"),
  rowOf: (el) => el.closest?.("#tree button.file"),
  describe: (row) => {
    const folder = row.closest("details.folder");
    if (!folder || !api?.previewChild) return null;
    return {
      beside: $("#sidebar"),
      label: row.dataset.name,
      load: () => previewTreeNote(folder.dataset.id, row.dataset.name),
      open: () => row.click(),
    };
  },
});
wireCodeBlocks($("#content"), toast);
wireCodeBlocks($("#rich"), toast);
wireDetailsFold($("#content"), {
  scroller: $("#reader"),
  onToggle: () => {
    capture();
    scheduleSession();
  },
});
wireDetailsFold($("#rich"), {
  scroller: $("#rich-reader"),
  selector: "details.front-matter, details.fm-more",
});
wireImageErrors(api, toast);
let locationTimer;
function highlightLocation(from, to = from + 1) {
  clearTimeout(locationTimer);
  CSS.highlights?.delete("folio-location");
  $("#content")
    .querySelectorAll(".located")
    .forEach((el) => el.classList.remove("located"));
  const first = findPosition($("#content"), from);
  const last = findPosition($("#content"), Math.max(from, to - 1));
  if (first?.range && last?.range && CSS.highlights) {
    const range = document.createRange();
    range.setStart(first.range.startContainer, first.range.startOffset);
    range.setEnd(last.range.endContainer, last.range.endOffset);
    CSS.highlights.set("folio-location", new Highlight(range));
  } else first?.element.classList.add("located");
  locationTimer = setTimeout(() => {
    CSS.highlights?.delete("folio-location");
    first?.element.classList.remove("located");
  }, 1800);
}
function sourceToPreview() {
  if (!active || active.mode === "read") return;
  render(false);
  const { from, to } = view.state.selection.main;
  goToAnchor(active, { from, y: 32 }, { expand: true });
  highlightLocation(from, to);
  active.pane = "editor";
}
// Task boxes in the preview edit the source ("[ ]" <-> "[x]") exactly as typing
// would, so the change marks the note dirty, saves normally and can be undone.
const TASK_MARKER = /^([ \t>]*(?:[-*+]|\d+[.)])[ \t]+)\[([ xX])\]/;
$("#content").addEventListener("change", (event) => {
  const box = event.target.closest?.("input.task-list-item-checkbox");
  if (!box || !active) return;
  if (active.preview) {
    box.checked = !box.checked;
    return;
  }
  // Positions after an edit not yet rendered may name another task: map them
  // through the edits since the last render. Blocks rendered on their own
  // since (direct editing) carry newer positions: render first then, and
  // go on only with a box the render kept.
  if (active.previewText !== active.text && active.partial) {
    clearTimeout(renderingTimer);
    render(true);
    if (active.previewText !== active.text || !box.isConnected) {
      box.checked = !box.checked;
      toast(t("预览正在更新，请稍后再试。"));
      return;
    }
  }
  let from = Number(box.closest("li.task-list-item[data-from]")?.dataset.from);
  if (active.previewText !== active.text && active.pending)
    from = active.pending.mapPos(from, 1);
  const doc = view.state.doc;
  const match =
    Number.isInteger(from) &&
    from <= doc.length &&
    doc.sliceString(from, doc.lineAt(from).to).match(TASK_MARKER);
  if (!match) {
    box.checked = !box.checked;
    toast(t("无法定位该任务的源码，未修改"));
    return;
  }
  const at = from + match[1].length + 1;
  view.dispatch({
    changes: { from: at, to: at + 1, insert: box.checked ? "x" : " " },
    userEvent: "input.task",
  });
});
$("#content").addEventListener("dblclick", (event) => {
  // Without the source pane, a double click has no source to show.
  if (active.mode === "edit" && !sourcePaneShown()) return;
  if (event.target.closest("button,a,summary,input")) return;
  const hit = atPoint($("#content"), event.clientX, event.clientY);
  if (!hit) return;
  constrainWordSelection($("#content"), hit);
  const selected = selectionSource($("#content"));
  // A word selection belongs to the formatting tools: in split editing, and in
  // Read mode with its format bar on (it stays in Read mode).
  // Alt-double-click retains the explicit source-location gesture. An
  // inline formula double-clicked there is selected whole, as a word (and,
  // as for a word, Shift+click then extends by characters, not words with
  // their trailing spaces).
  const formula =
    active.mode === "read" &&
    settings.readingFormat &&
    !selected &&
    !event.altKey &&
    event.target.closest(".formula[data-from]");
  if (formula) {
    const range = document.createRange();
    range.selectNode(formula);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  }
  if (
    active.mode === "read" &&
    settings.readingFormat &&
    (selected || formula) &&
    !event.altKey
  )
    return;
  if (active.mode === "edit" && selected && !event.altKey) {
    view.dispatch({
      selection: { anchor: selected.from, head: selected.to },
      effects: EditorView.scrollIntoView(selected.from, { y: "center" }),
    });
    active.pane = "preview";
    return;
  }
  const from = Math.min(selected?.from ?? hit.from, view.state.doc.length),
    to = Math.min(selected?.to ?? hit.to ?? from + 1, view.state.doc.length);
  // The clicked place stays where it is on screen (it used to move to 80 px
  // below the top: a jump of a screen's height under the pointer).
  const anchor = { from, y: anchorOffset($("#reader"), { from }) ?? 80 };
  if (active.mode === "read") setMode("edit", { anchor });
  const doc = active;
  requestAnimationFrame(() => {
    if (active !== doc || doc.mode === "read") return;
    goToAnchor(doc, anchor, { expand: true });
    // Into the editor: the word (or the place) selected there.
    if (richActive(doc)) {
      richEditor.selectSource(from, to);
      active.anchor = anchor;
      currentAnchor = { id: doc.id, anchor };
      return;
    }
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    view.focus();
    active.pane = "preview";
    active.anchor = anchor;
    currentAnchor = { id: doc.id, anchor };
    highlightLocation(from, to);
  });
});
$("#content").addEventListener(
  "click",
  run(async (event) => {
    const fold = event.target.closest(".fold, .section-rail, .section-summary");
    if (fold) {
      const section = fold.closest(".note-section"),
        collapsed = !section.classList.contains("collapsed");
      setSectionCollapsed(section, collapsed, {
        animate: true,
        scroller: $("#reader"),
        anchor: section.firstElementChild,
        onDone: () => outline.schedule(),
      });
      capture();
      scheduleSession();
      outline.schedule();
      updateOutlineFold();
      return;
    }
    const link = event.target.closest("a");
    if (!link) return;
    event.preventDefault();
    await navigateLink(link.getAttribute("href") || "");
  }),
);
$("#reader").addEventListener(
  "load",
  () => {
    if (currentAnchor?.id === active?.id && !restoring)
      restoreAnchor($("#reader"), currentAnchor.anchor);
  },
  true,
);
$("#reader").addEventListener(
  "error",
  (e) => {
    if (e.target.tagName === "IMG") e.target.classList.add("image-error");
  },
  true,
);
for (const name of ["wheel", "pointerdown", "keydown"])
  $("#reader").addEventListener(
    name,
    () => {
      if (active) active.pane = "preview";
      currentAnchor = null;
    },
    { passive: true },
  );
let scrollFrame = 0;
function scrolled(event) {
  const target = event?.target;
  if (
    target === view.scrollDOM &&
    target._measureTop != null &&
    Math.abs(target.scrollTop - target._measureTop) <= 2
  ) {
    target._measureTop = null;
    return;
  }
  lastScrollAt = performance.now();
  outline.schedule(true);
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    updateStatus();
    scheduleSession();
  });
}
$("#reader").addEventListener("scroll", scrolled, { passive: true });
$("#rich-reader").addEventListener("scroll", scrolled, { passive: true });
view.scrollDOM.addEventListener("scroll", scrolled, { passive: true });
// Scrolled by hand: an outline entry clicked is no longer kept marked.
for (const scroller of [$("#reader"), $("#rich-reader"), view.scrollDOM])
  for (const name of ["wheel", "pointerdown", "keydown"])
    scroller.addEventListener(name, () => outline.release(), {
      passive: true,
    });
// Chromium re-hit-tests the page after every scroll step to update hover. With
// rendered formulas (KaTeX positions thousands of spans) each test took ~12 ms
// and made wheel scrolling stutter. While the reader scrolls, a transparent
// layer on top answers those tests immediately. Not during a drag: selecting
// past the edge auto-scrolls and needs the text underneath.
const scrollShield = document.createElement("div");
scrollShield.className = "scroll-shield";
scrollShield.setAttribute("aria-hidden", "true");
$("#reader").prepend(scrollShield);
let pointerHeld = false,
  shieldTimer = 0;
const lowerShield = () => {
  clearTimeout(shieldTimer);
  scrollShield.classList.remove("raised");
};
document.addEventListener(
  "pointerdown",
  () => {
    pointerHeld = true;
    lowerShield();
  },
  { capture: true, passive: true },
);
for (const name of ["pointerup", "pointercancel"])
  document.addEventListener(name, () => (pointerHeld = false), {
    capture: true,
    passive: true,
  });
// A real pointer move (hover, aiming a click) lowers it at once.
document.addEventListener("pointermove", lowerShield, {
  capture: true,
  passive: true,
});
// Raised by the reader's own wheel and scrolling keys only; jumps, restores
// and history returns scroll programmatically and never raise it. It stays
// up while that scroll (and its smooth animation) continues.
const scrollKeys = new Set([
  "PageDown",
  "PageUp",
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
  " ",
]);
const raiseShield = () => {
  if (pointerHeld) return;
  scrollShield.classList.add("raised");
  clearTimeout(shieldTimer);
  shieldTimer = setTimeout(lowerShield, 150);
};
$("#reader").addEventListener("wheel", raiseShield, { passive: true });
$("#reader").addEventListener(
  "keydown",
  (event) => {
    if (scrollKeys.has(event.key) && !event.target.closest("input, textarea"))
      raiseShield();
  },
  { passive: true },
);
$("#reader").addEventListener(
  "scroll",
  () => {
    if (scrollShield.classList.contains("raised")) raiseShield();
  },
  { passive: true },
);

function replaceIndexTab(doc, payload) {
  doc.saving = false;
  doc.closing = false;
  sentDrafts.delete(doc.id);
  if (payload.file) {
    doc.generated = null;
    doc.fileId = payload.file.id;
    doc.path = payload.file.path;
    doc.name = payload.file.name;
    doc.text = payload.file.text || "";
    doc.base = doc.text;
    doc.version = payload.file.version || null;
  } else {
    const title = payload.generated.title || payload.generated.name;
    doc.generated = payload.generated;
    doc.fileId = null;
    doc.path = payload.generated.path;
    doc.name = title;
    doc.text = `# ${title}\n`;
    doc.base = doc.text;
    doc.version = null;
    if (doc.mode === "source") doc.mode = "read";
  }
  doc.epoch = 0;
  doc.conflict = null;
  doc.html = null;
  doc.htmlText = null;
  doc.indexKey = null;
  doc.folds = [];
  doc.details = null;
  doc.anchor = { from: 0, top: true };
  doc.state = stateFor(doc);
  if (active === doc) {
    setEditorState(doc.state);
    $("#panes").dataset.mode = doc.mode;
    render(false);
    updateTabs();
    updateModes();
    showConflict();
    restoreSoon(doc, doc.anchor);
    updateHistoryButtons();
    scheduleSession();
    if (doc.fileId) run(() => checkDisk(doc))();
    if (settings.sidebar) run(followCurrentFolder)();
    updateBreadcrumb();
  } else {
    updateTabs();
    activateTab(doc);
  }
  return doc;
}

let breadcrumbEpoch = 0;
let breadcrumbTimer = 0;
function scheduleBreadcrumb() {
  clearTimeout(breadcrumbTimer);
  breadcrumbTimer = setTimeout(() => updateBreadcrumb(), 180);
}
async function updateBreadcrumb() {
  clearTimeout(breadcrumbTimer);
  const epoch = ++breadcrumbEpoch;
  const doc = activeNote();
  if (!doc || !settings.showBreadcrumb || !api?.breadcrumb) {
    breadcrumb?.clear();
    return;
  }
  const drafts = tabs
    .filter(
      (t) => !t.generated && t.path && dirty(t) && isIndexName(t.name || ""),
    )
    .map((t) => ({ path: t.path, text: t.text }));
  let query = null;
  if (doc.generated?.folderId) {
    query = { folderId: doc.generated.folderId, drafts };
  } else if (doc.fileId) {
    const title = isIndexName(doc.name || "")
      ? null
      : (leadingHeading(doc.text)?.title ?? null);
    query = { fileId: doc.fileId, title, drafts };
  }
  if (!query) {
    breadcrumb?.clear();
    return;
  }
  const data = await api.breadcrumb(query).catch(() => null);
  if (epoch !== breadcrumbEpoch || active !== doc || !settings.showBreadcrumb)
    return;
  if (doc.generated) {
    const leafName = data?.segments?.at(-1)?.name;
    if (
      leafName &&
      (doc.generated.title !== leafName || doc.name !== leafName)
    ) {
      doc.generated = { ...doc.generated, title: leafName };
      doc.name = leafName;
      doc.text = `# ${leafName}\n`;
      doc.base = doc.text;
      updateTabs();
      render(false);
    }
  }
  breadcrumb?.render(data);
}
breadcrumb = createBreadcrumb({
  readHost: $("#breadcrumb-read"),
  richHost: $("#breadcrumb-rich"),
  menuHost: $("#breadcrumb-menu"),
  scrollers: [$("#reader"), $("#rich-reader")],
  onOpenFolder: (target) =>
    run(() =>
      openFolderView(
        {
          id: target.folderId,
          name: target.name,
          title: target.name,
          path: target.path,
        },
        { replace: Boolean(active && indexView.applies(active)) },
      ),
    )(),
  onOpenNote: (target) =>
    run(() => openChildNote(target.folderId, target.fileName))(),
});

async function openChildNote(folderId, name, opts = {}) {
  if (!api?.openChild || !folderId || !name) return null;
  const file = await api.openChild(folderId, name);
  if (!file) return null;
  const doc = add(
    file,
    opts.replaceStart || opts.insertAfter ? opts : { opener: activeNote() },
  );
  finishBackgroundOpen(doc, opts);
  return doc;
}

async function findFolderIndex(folderId) {
  if (!folderId) return null;
  if (api?.folderIndex) {
    const hit = await api.folderIndex(folderId).catch(() => null);
    if (hit) return hit;
  }
  if (api?.list) {
    const items = (await api.list(folderId).catch(() => null)) || [];
    const item = items.find(
      (c) => !c.directory && (c.index || isIndexName(c.name)),
    );
    if (item) return { path: item.path, name: item.name };
  }
  return null;
}

async function openFolderView(
  folder,
  {
    replace = false,
    activate = true,
    replaceStart = null,
    insertAfter = null,
  } = {},
) {
  if (!folder?.id) return null;
  const idx = await findFolderIndex(folder.id);
  const existing = idx?.path
    ? tabs.find(
        (t) =>
          !isStartTab(t) &&
          !t.generated &&
          t.path?.toLowerCase() === idx.path.toLowerCase(),
      )
    : tabs.find(
        (t) =>
          !isStartTab(t) &&
          t.generated &&
          t.generated.path?.toLowerCase() ===
            String(folder.path || "").toLowerCase(),
      );
  if (existing) {
    if (activate) {
      if (replaceStart && tabs.includes(replaceStart)) {
        removeStartTab(tabs, replaceStart);
        if (active === replaceStart) active = null;
      }
      activateTab(existing);
    }
    return existing;
  }
  let payload;
  if (idx && api?.openChild) {
    const file = await api.openChild(folder.id, idx.name);
    if (!file) return null;
    payload = { file };
  } else {
    payload = {
      generated: {
        folderId: folder.id,
        name: folder.name,
        title: folder.title || folder.name,
        path: folder.path,
      },
    };
  }
  const current = activeNote();
  if (replace && current && indexView.applies(current) && !dirty(current))
    return replaceIndexTab(current, payload);
  const genTitle =
    payload.generated?.title || payload.generated?.name || folder.name;
  const doc = add(
    payload.file || {
      name: genTitle,
      path: payload.generated.path,
      text: `# ${genTitle}\n`,
      generated: payload.generated,
    },
    {
      activate,
      replaceStart,
      insertAfter,
      opener: replaceStart || insertAfter ? null : current,
    },
  );
  finishBackgroundOpen(doc, { activate });
  return doc;
}

async function openFiles({ background = false } = {}) {
  if (!api) return toast(t("请运行桌面版以访问本地文件"));
  const origin = isStartTab(active) ? active : null;
  const picked = await api.pickFiles();
  if (!picked.length) return;
  if (!origin) {
    for (const file of picked) add(file);
    return;
  }
  if (background) {
    let after = origin;
    for (const file of picked) {
      const doc = add(file, {
        activate: false,
        insertAfter: after && !after.groupId ? after : null,
      });
      if (doc && !doc.groupId) after = doc;
    }
    updateTabs();
    scheduleSession();
    return;
  }
  let replaced = false,
    after = null;
  for (const file of picked) {
    if (!replaced && tabs.includes(origin)) {
      const doc = add(file, { activate: true, replaceStart: origin });
      if (doc) {
        replaced = true;
        after = doc;
      }
    } else {
      const doc = add(file, {
        activate: true,
        insertAfter: after && !after.groupId ? after : null,
      });
      if (doc && !doc.groupId) after = doc;
    }
  }
}
const {
  openFolder,
  renderTree,
  followCurrentFolder,
  refresh: refreshLibrary,
  focusSearch,
  researchText,
  showExcluded,
  menuFor: treeMenu,
  repairLink,
  revealPath,
  renameTo,
  undoMove,
  lastMoveInfo,
  unifyNote,
  nameSaved,
  leavesFocus: leavesFolderFocus,
} = createLibrary({
  api,
  roots,
  getActive: () => activeNote(),
  getSettings: () => settings,
  add,
  run,
  report: toast,
  changed: () => {
    scheduleSession();
    // Folders added, removed or moved: the start page lists them.
    if (!$("#home").hidden) {
      showContents();
      run(showRecent)();
    }
  },
  openResult: openSearchResult,
  openFolderView,
  isUnsaved: (path) =>
    tabs.some(
      (doc) => doc.path?.toLowerCase() === path.toLowerCase() && dirty(doc),
    ),
  unsavedUnder: (path) =>
    tabsUnder(path)
      .filter((doc) => dirty(doc) || doc.saving)
      .map((doc) => doc.name),
  renamed: (moved) => {
    // Names and files in the shown index's folder may have changed.
    indexView.invalidate("library");
    for (const file of moved)
      for (const doc of tabs)
        if (doc.fileId === file.id) {
          doc.path = file.path;
          doc.name = file.name;
        }
    if (moved.length) {
      updateTabs();
      scheduleSession();
      // A note moved may have been rewritten (its links) where it went,
      // while its folder was not watched: saved tabs read it again.
      run(() => checkDisk())();
    }
  },
  trashed: (path) => {
    // Checked unsaved first; closing asks nothing.
    for (const doc of tabsUnder(path)) run(() => closeTab(doc))();
  },
  // A note being saved but otherwise unchanged is not one: main finds it
  // locked and says it could not be updated.
  drafts: () =>
    tabs.filter((doc) => doc.path && dirty(doc)).map((doc) => doc.path),
  draftLinks: (moves, anchors = []) =>
    tabs.flatMap((doc) => {
      if (!doc.path || !dirty(doc) || !(moves.length || anchors.length))
        return [];
      const { count } = rewriteLinks(doc.text, {
        from: doc.path,
        file: movedPathOf(doc.path, moves),
        moves,
        anchors: anchors.map((a) => ({
          ...a,
          file: movedPathOf(a.source || a.file, moves),
        })),
      });
      return count ? [{ path: doc.path, name: doc.name, links: count }] : [];
    }),
  // A repair for a note open with unsaved changes: applied to its draft as
  // the reader's own edit (Ctrl+Z takes it back).
  repaired: (draft) => {
    const doc = tabs.find((d) => d.path && samePath(d.path, draft.path));
    if (!doc) return;
    let text = doc.text;
    if (draft.kind === "relocate")
      text = rewriteLinks(text, { file: doc.path, moves: draft.moves }).text;
    else if (draft.kind === "rename")
      text =
        applyIndexOp(text, {
          kind: "rename",
          from: draft.from,
          to: draft.to,
        }) ?? text;
    else if (draft.kind === "remove")
      text = draft.index
        ? (removeEntriesTo(text, doc.path, draft.target) ?? text)
        : unlinkTarget(text, { file: doc.path, target: draft.target }).text;
    if (text !== doc.text) replaceDraft(doc, text, { history: true });
  },
  patchDrafts: ({
    moves = [],
    links = false,
    drafts: edits = [],
    anchors = [],
    reread = false,
  }) => {
    let patched = 0;
    for (const doc of tabs) {
      if (!doc.path || !dirty(doc)) continue;
      let text = doc.text;
      // The index's own changes first (they name entries as they were),
      // then the links, both into the draft: nothing is written under it.
      // A renamed note's own name (its heading) is one of these changes.
      for (const { path, ops } of edits)
        if (
          samePath(path, doc.path) ||
          samePath(movedPathOf(path, moves), doc.path)
        )
          for (const op of ops)
            text =
              (op.kind === "note-name"
                ? setNoteName(text, op)
                : applyIndexOp(text, op)) ?? text;
      if (links && (moves.length || anchors.length))
        text = rewriteLinks(text, {
          from: doc.path,
          file: movedPathOf(doc.path, moves),
          moves,
          anchors,
        }).text;
      if (text === doc.text) continue;
      replaceDraft(doc, text);
      patched++;
    }
    // Saved notes in every tab may have been rewritten on disk (links, a
    // moved note's own links, an index, a repair): read again now, not
    // when shown.
    if (moves.length || edits.length || reread)
      for (const doc of tabs)
        if (doc.fileId && !dirty(doc)) run(() => checkDisk(doc))();
    return patched;
  },
  copyLink: (path) => linkHere.copyNote(path),
  changeSettings: (patch) => changeSettings(patch),
  newNoteText: (name) =>
    settings.newNoteProperties
      ? templateNote(settings.propertyTemplate, {
          title: name.replace(/\.[^.]+$/, ""),
        })
      : "",
  openNew: (file) => {
    const doc = add(file);
    if (doc) editNewNote(doc);
  },
});
// The same path, letter case aside (Windows).
const samePath = (a, b) => a.toLowerCase() === b.toLowerCase();
// Open tabs of this note, or of the notes under this folder.
function tabsUnder(path) {
  const key = path.toLowerCase().replace(/[\\/]+$/, "");
  return tabs.filter((doc) => {
    const p = doc.path?.toLowerCase();
    return (
      p && (p === key || p.startsWith(key + "\\") || p.startsWith(key + "/"))
    );
  });
}
// A library search result: open the note at the hit's line and mark the word
// there with the find bar (Enter steps to the next occurrence).
async function openSearchResult(path, hit, terms) {
  const file = await api.openFromLibrary(path);
  if (!add(file)) return;
  if (!hit) return;
  const n = Math.max(1, Math.min(hit.line, view.state.doc.lines)),
    line = view.state.doc.line(n);
  const from = Math.min(line.to, line.from + Math.max(0, hit.column - 1));
  jump(from);
  if (active.mode === "source") return;
  const text = hit.snippet
    .map(([part]) => part)
    .join("")
    .toLowerCase();
  const term = terms.find((word) => text.includes(word)) || terms[0];
  // After the jump has rendered and placed the note.
  setTimeout(
    () => requestAnimationFrame(() => findBar.reveal(term, from)),
    120,
  );
}
function contextMenu(e, doc) {
  if (isStartTab(doc)) {
    const index = tabs.indexOf(doc);
    showContext(e, [
      [t("关闭"), () => closeTab(doc), false],
      [t("关闭其他"), () => closeOtherTabs(doc), tabs.length <= 1],
      [
        t("关闭右侧"),
        () => closeTabsToRight(doc),
        index < 0 || index >= tabs.length - 1,
      ],
    ]);
    return;
  }
  showContext(e, [
    [t("在文件夹中显示"), () => api.reveal(doc.fileId), !doc.fileId],
    [t("刷新文件"), () => checkDisk(doc, true), !doc.fileId],
    ...tabBar.actions(doc),
    [t("关闭标签"), () => closeTab(doc), false],
  ]);
}
const { showContext, dismiss: dismissMenus } = createMenus({
  run,
  appMenuEntries: () => [
    [t("导出 PDF…"), "", commands.exportPDF, !activeNote() || exporting],
    [t("导出 HTML…"), "", commands.exportHTML, !activeNote() || exporting],
  ],
});
// Right-click in the library: new, rename, reveal, Recycle Bin; a library
// folder moves up or down or leaves the library (src/library.js).
$("#tree").addEventListener("contextmenu", (event) => {
  const items = treeMenu(event.target);
  if (!items) return;
  event.preventDefault();
  showContext(event, items);
});
// Right-click in the note: copy, and copy a link to the place under the
// pointer (adding an anchor there if it has none).
$("#content").addEventListener("contextmenu", (event) => {
  if (!active || event.target.closest("input,textarea")) return;
  event.preventDefault();
  const selection = window.getSelection();
  const selected =
    selection &&
    !selection.isCollapsed &&
    $("#content").contains(selection.anchorNode);
  // A link whose target is gone (marked by backlinks.js): repaired on the
  // reader's word.
  const broken = event.target.closest(
    'a.link-broken[data-broken="missing-file"]',
  );
  showContext(event, [
    ...(broken && active.path
      ? [
          [
            t("修复链接…"),
            () => repairLink(active.path, broken.getAttribute("href")),
          ],
          null,
        ]
      : []),
    ...(selected
      ? [
          [
            t("复制"),
            () => {
              if (document.execCommand("copy")) toast(t("已复制"));
              else toast(t("复制失败"));
            },
          ],
        ]
      : []),
    [t("复制指向这里的链接"), () => linkHere.copy(event.target), !active.path],
    ...(selected && marks
      ? (() => {
          // The selection as it is now: the menu click may change it.
          const source = selectionSpan(
            $("#content"),
            active.previewText ?? active.text,
          );
          return [
            [
              t("标记给 AI… Ctrl+Alt+M"),
              () => marks.startNew(source),
              !marks.available(),
            ],
          ];
        })()
      : []),
    null,
    ...propertyActions(active),
  ]);
});
// The note's properties from its menus: the first one, asked for in Edit
// mode, for a note without any; and the default ones (the template's of
// Settings → Editing), leaving those the note has as they are.
function propertyActions(doc) {
  if (!doc || isDiffDocument(doc) || doc.preview || proposals?.shown(doc))
    return [];
  const front = splitFront(doc.text);
  const yaml = front?.yaml ?? "";
  const merged = mergeTemplate(yaml, settings.propertyTemplate, {
    title: doc.path ? doc.name.replace(/\.[^.]+$/, "") : "",
  });
  return [
    ...(front ? [] : [[t("添加属性"), () => addProperty(doc)]]),
    [t("添加默认属性"), () => changeFront(doc, merged), merged === yaml],
  ];
}
// Add a property (the menu's "Add property", the properties button of the
// format toolbar), in Edit mode: a note without any asks for the first at its top;
// one with properties unfolds its card there and asks for one more. In the
// source, the caret goes to the front matter (an empty one made first).
function addProperty(doc = active) {
  if (!doc || doc !== active || !propertyActions(doc).length) return;
  if (doc.mode !== "edit") setMode("edit");
  // An index file: its front matter's YAML opens in place (made first
  // when it has none), not in the hidden source pane.
  if (indexView.applies(doc)) {
    if (!splitFront(doc.text)) changeFront(doc, "");
    clearTimeout(renderingTimer);
    render(true);
    indexView.editFront();
    return;
  }
  let tries = 0;
  const ask = () => {
    if (active !== doc) return;
    if (richActive(doc) && !doc.richBlocked) {
      if (richEditor.doc === doc && richEditor.askProperty()) return;
      if (++tries < 30) return requestAnimationFrame(ask);
    }
    // The editor shows the note's properties but did not ask: leave them.
    if (splitFront(doc.text) && richActive(doc)) return;
    if (!splitFront(doc.text)) changeFront(doc, "");
    const front = splitFront(doc.text);
    view.dispatch({
      selection: { anchor: front.to },
      scrollIntoView: true,
    });
    view.focus();
  };
  ask();
}
// The note's front matter set to `yaml` (made at the top when it has
// none). Through the editor of Edit mode while it shows the note, so its
// undo takes the change back; else as one change in the source.
// `history: false` for a change that is not the writer's own.
function changeFront(doc, yaml, { history = true } = {}) {
  const next = withFront(doc.text, yaml);
  if (next === doc.text) return;
  if (
    doc === active &&
    richActive(doc) &&
    richEditor.doc === doc &&
    doc.rich?.text === doc.text
  ) {
    richEditor.setFrontMatter(yaml.replace(/\r\n/g, "\n"), { history });
    if (doc.text === next) return;
  }
  replaceDraft(doc, next, { history });
}
// A note's text set to `next` as one change (the span that differs), into
// the editor when it shows the note. history: false for a change that is
// not the writer's own (links that follow a rename or move): it stays out
// of undo, and the tab stays unsaved; nothing is written.
function replaceDraft(doc, next, { history = false } = {}) {
  const old = doc.text;
  let from = 0;
  while (from < old.length && old[from] === next[from]) from++;
  let end = 0;
  while (
    end < old.length - from &&
    end < next.length - from &&
    old[old.length - 1 - end] === next[next.length - 1 - end]
  )
    end++;
  const spec = {
    changes: {
      from,
      to: old.length - end,
      insert: next.slice(from, next.length - end),
    },
    annotations: history ? [] : [Transaction.addToHistory.of(false)],
  };
  if (doc === active) return view.dispatch(spec);
  doc.state = doc.state ? doc.state.update(spec).state : null;
  doc.text = next;
  doc.epoch++;
  doc.htmlText = null;
}
wireFileDrop({
  insertImages: (files, event) => imageInsertion.insert(files, event),
  api,
  opened: (docs) => docs.forEach((doc) => add(doc)),
  report: toast,
});
function zoom(delta) {
  capture();
  settings.zoom = Math.max(
    50,
    Math.min(200, delta === 0 ? 100 : settings.zoom + delta),
  );
  applySettings();
  const doc = activeNote();
  if (doc) requestAnimationFrame(() => activeNote() === doc && restore(doc));
  scheduleSession();
}
// The sidebar at its set width, or narrower when the window leaves less.
function showSidebarWidth() {
  const other = $("#right-sidebar");
  const width = Math.min(
    settings.sidebarWidth,
    maxSidebarWidth(innerWidth, other && !other.hidden ? other.offsetWidth : 0),
  );
  document.documentElement.style.setProperty("--sidebar-width", width + "px");
}
function applySettings() {
  const themeChanged =
    document.documentElement.dataset.theme !== settings.theme;
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.style.setProperty(
    "--note-zoom",
    String(settings.zoom / 100),
  );
  document.documentElement.style.setProperty("--split", settings.split + "%");
  showSidebarWidth();
  // Edit mode with or without the source pane (Settings → Editing).
  updateSplit();
  $("#split").setAttribute("aria-valuenow", String(settings.split));
  $("#zoom-reset").textContent = settings.zoom + "%";
  document.documentElement.dataset.wide = String(settings.wide);
  smoothScroll.set(settings.smoothScroll);
  backlinks?.decorateOutline();
  $("#width-toggle").setAttribute("aria-pressed", String(settings.wide));
  $("#width-toggle").title = settings.wide ? t("切换为窄版") : t("切换为宽版");
  applyAppearance(settings, typoLab);
  // Emphasis beside CJK text read differently: every note is read again.
  if (setCjkEmphasis(settings.cjkEmphasis)) {
    for (const doc of tabs) {
      doc.htmlText = null;
      doc.rich = null;
    }
    previewCache.clear();
    if (activeNote()) render(true);
  }
  paintAiSettings?.();
  refreshColorButtons();
  updateHistoryButtons();
  if (themeChanged) {
    renderDiagrams($("#content"), settings.theme, () => {});
    richEditor?.redraw();
  }
}
function watchDevicePixelRatio() {
  let stop = null;
  const listen = () => {
    stop?.();
    const mq = window.matchMedia?.(`(resolution: ${devicePixelRatio}dppx)`);
    if (!mq) return;
    const onChange = () => {
      applyAppearance(settings, typoLab);
      listen();
    };
    mq.addEventListener("change", onChange, { once: true });
    stop = () => mq.removeEventListener("change", onChange);
  };
  listen();
}
watchDevicePixelRatio();
function changeSettings(patch) {
  if ("language" in patch && patch.language !== settings.language) {
    // The interface is built once in its language: save tabs and drafts
    // (main switches menus and tray on receipt), then rebuild the page.
    settings.language = patch.language;
    try {
      localStorage.setItem("folio-language", patch.language);
    } catch {
      /* The browser demo just follows the browser language. */
    }
    return Promise.resolve(api ? flushSession() : null)
      .catch(() => {})
      .then(() => location.reload());
  }
  const geometryChanged = Object.keys(patch).some((key) =>
    [
      "zoom",
      "typeface",
      "readingCjk",
      "readingLatin",
      "uiFont",
      "uiFamily",
      "codeFont",
      "codeFamily",
      "readingStyle",
      "columnWidth",
      "weight",
      "wide",
      ...(typoLab ? ["typoLab"] : []),
      "sidebar",
      "outline",
      "librarySide",
      "outlineSide",
      "split",
      "editSplit",
    ].includes(key),
  );
  if (geometryChanged) capture();
  Object.assign(settings, patch);
  applySettings();
  if ("richEdit" in patch && activeNote()) render(false);
  if ("searchExclude" in patch) showExcluded();
  if ("groupCounts" in patch) updateTabs();
  if ("showBreadcrumb" in patch) updateBreadcrumb();
  if (patch.sidebar === true) run(followCurrentFolder)();
  const doc = activeNote();
  if (doc && geometryChanged)
    requestAnimationFrame(() => {
      if (active === doc) restore(doc);
    });
  scheduleSession();
}
function scheduleSession() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => run(flushSession)(), 700);
  maxSessionTimer ??= setTimeout(() => run(flushSession)(), 5000);
}
// Tab id -> epoch of the draft main last accepted. Unchanged drafts are not
// resent on every scroll/5 s flush; main keeps the last copy it received.
const sentDrafts = new Map();
async function flushSession() {
  clearTimeout(sessionTimer);
  clearTimeout(maxSessionTimer);
  maxSessionTimer = null;
  if (!api) return;
  capture();
  const drafts = new Map();
  const persisted = tabs.filter((t) => shouldPersistTab(t, dirty));
  const entries = persisted.map((t) => {
    const changed = dirty(t);
    if (changed) drafts.set(t.id, t.epoch);
    return {
      id: t.id,
      fileId: t.fileId,
      generatedFolderId: t.generated?.folderId || null,
      name: t.name,
      // A dirty untitled note travels once, as its draft.
      content: t.fileId || t.generated || changed ? undefined : t.text,
      mode: t.mode,
      groupId: t.groupId || null,
      pane: t.pane,
      anchor: t.anchor,
      folds: t.folds,
      details: t.details,
      ...(!changed
        ? {}
        : sentDrafts.get(t.id) === t.epoch
          ? { keepDraft: true }
          : { draft: t.text, base: t.base, version: t.version }),
    };
  });
  try {
    await api.session({
      settings,
      roots: roots.map((r) => r.id),
      active: sessionActiveKey(tabs, active, lastActiveNote, dirty),
      tabs: entries,
    });
  } catch (error) {
    // Never trust main's copy after a failure; retry once with every draft in full.
    sentDrafts.clear();
    if (entries.some((entry) => entry.keepDraft)) return flushSession();
    throw error;
  }
  sentDrafts.clear();
  for (const [id, epoch] of drafts) sentDrafts.set(id, epoch);
}
const commands = {
  back: () => hardwareNavigation(-1, "native"),
  forward: () => hardwareNavigation(1, "native"),
  open: () => openFiles(),
  folder: openFolder,
  newTab: () => {
    const res = openStartTabEntry(tabs, createStartDoc);
    if (res.tab) activateTab(res.tab);
  },
  new: ({ background = false } = {}) => {
    // With the default properties when asked (Settings → Editing); as
    // written it is not an unsaved change.
    const text = settings.newNoteProperties
      ? templateNote(settings.propertyTemplate, {})
      : "";
    const origin = isStartTab(active) ? active : null;
    if (origin && background) {
      const doc = add(
        { name: t("未命名.md"), text },
        { activate: false, insertAfter: origin },
      );
      if (doc) {
        doc.mode = "edit";
        updateTabs();
        scheduleSession();
      }
      return;
    }
    const doc = add(
      { name: t("未命名.md"), text },
      origin ? { replaceStart: origin } : { opener: activeNote() },
    );
    if (doc) editNewNote(doc);
  },
  save: () => {
    const doc = activeNote();
    if (!doc) return;
    if (doc.generated) return toast(t("自动生成的目录为只读视图"));
    return save();
  },
  saveAs: () => {
    const doc = activeNote();
    if (!doc) return;
    if (doc.generated) return toast(t("自动生成的目录为只读视图"));
    return save(true);
  },
  refresh: () => {
    const doc = activeNote();
    if (doc) return checkDisk(doc, true);
  },
  exportHTML: () => exportActive("html"),
  exportPDF: () => exportActive("pdf"),
  read: () => setMode("read"),
  edit: () => setMode("edit"),
  source: () => setMode("source"),
  zoomIn: () => zoom(10),
  zoomOut: () => zoom(-10),
  hide: () => commands.close("hide"),
  quit: () => commands.close("quit"),
  desktopSettings: () => openDesktopSettings(),
  close: async (intent = "close") => {
    if (tabs.some((t) => t.saving)) {
      toast(t("文件正在保存，请完成后再关闭"));
      return;
    }
    // Report a failed recovery write instead of aborting: main asks whether to quit anyway.
    const failure = await flushSession().then(
      () => null,
      (error) => error.message || String(error),
    );
    await api.closeReady(intent, failure);
  },
};
let exporting = false;
async function exportActive(format) {
  const current = activeNote();
  if (!current || exporting) return;
  exporting = true;
  const doc = {
    text: current.text,
    fileId: current.fileId,
    name: current.name,
  };
  try {
    const { exportNote } = await import("./export.js");
    const result = await exportNote(format, {
      doc,
      toc: settings.exportToc,
    });
    if (!result.canceled)
      toast(
        result.warnings?.length
          ? t("已导出；{count} 项内容无法完整嵌入：{first}", {
              count: result.warnings.length,
              first: result.warnings[0],
            })
          : t("已导出 {format}", { format: format.toUpperCase() }),
      );
  } finally {
    exporting = false;
  }
}
for (const [id, fn] of Object.entries({
  open: () => openFiles(),
  folder: openFolder,
  "folder-empty": openFolder,
  "start-open": (event) =>
    openFiles({ background: Boolean(event?.ctrlKey || event?.metaKey) }),
  "start-folder": openFolder,
  "start-new": (event) =>
    commands.new({ background: Boolean(event?.ctrlKey || event?.metaKey) }),
  new: commands.newTab,
  save: commands.save,
  "width-toggle": () => changeSettings({ wide: !settings.wide }),
  "zoom-out": () => zoom(-10),
  "zoom-in": () => zoom(10),
  "zoom-reset": () => zoom(0),
  theme: () => {
    changeSettings({ theme: settings.theme === "light" ? "dark" : "light" });
  },
  "sidebar-toggle": () => {
    changeSettings({ sidebar: !settings.sidebar });
  },
  "outline-toggle": () => changeSettings({ outline: !settings.outline }),
}))
  $("#" + id).onclick = run(fn);
for (const [id, fn] of Object.entries({
  "start-open": () => openFiles({ background: true }),
  "start-new": () => commands.new({ background: true }),
})) {
  const el = $("#" + id);
  el.onmousedown = (event) => {
    if (event.button === 1) event.preventDefault();
  };
  el.onauxclick = (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    run(fn)();
  };
}
for (const b of document.querySelectorAll("button[data-mode]"))
  b.onclick = () => setMode(b.dataset.mode);
wireAppearance(changeSettings, {
  getSettings: () => settings,
  typoLab,
  api,
  report: toast,
});
// Downloaded reading faces (src/user-fonts.js): a face that arrives or is
// removed changes the stacks' weights and the serif faces.
{
  let readyFiles = "";
  onFontState((state) => {
    const ready = Object.keys(state.files || {})
      .filter((id) => state.files[id].state === "ready")
      .join();
    if (ready === readyFiles) return;
    readyFiles = ready;
    applyAppearance(settings, typoLab);
  });
  startFonts();
}
paintAiSettings = wireAiSettings({
  api,
  getRoots: () => roots,
  getSettings: () => settings,
  change: changeSettings,
  report: toast,
});
marks = createMarks({
  api,
  content: $("#content"),
  reader: $("#reader"),
  button: $("#marks-button"),
  getActive: () => activeNote(),
  add: (file) => add(file),
  jump: (from) => jump(from),
  report: toast,
  run,
  surface: () =>
    richActive()
      ? {
          ranges: (from, to, out) => richEditor.ranges(from, to, out),
          selected: () => richEditor.selected(),
          scroller: $("#rich-reader"),
        }
      : null,
});
proposals = createProposals({
  api,
  bar: $("#proposal-bar"),
  button: $("#proposals-button"),
  content: $("#content"),
  getActive: () => activeNote(),
  tabs,
  add,
  closeTab,
  activate: activateTab,
  view,
  dirty,
  save,
  setMode,
  render: () => {
    clearTimeout(renderingTimer);
    render(false);
  },
  restore: (doc, anchor, options) => restoreSoon(doc, anchor, options),
  report: toast,
  run,
  showContext,
});
const openDesktopSettings = wireDesktopSettings({
  api,
  flush: () => flushSession(),
  close: (intent) => commands.close(intent),
  report: toast,
  // Other formats on or off: the folder list shows them or not.
  formatsChanged: () => run(refreshLibrary)(),
});
// The sidebar's width: its inner edge dragged, or its keys.
wireSidebarWidth({
  handle: $("#sidebar-resize"),
  sidebar: $("#sidebar"),
  otherDock: $("#right-sidebar"),
  getWidth: () => settings.sidebarWidth,
  apply: (width) =>
    document.documentElement.style.setProperty("--sidebar-width", width + "px"),
  save: (width) => {
    settings.sidebarWidth = width;
    scheduleSession();
  },
  capture,
  restore: () => {
    const doc = activeNote();
    if (doc) restore(doc);
  },
});
wireSplitPane({
  handle: $("#split"),
  panes: $("#panes"),
  getSettings: () => settings,
  capture,
  applySettings,
  restore: () => {
    const doc = activeNote();
    if (doc) restore(doc);
  },
  changed: scheduleSession,
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") dismissMenus();
  if ($("dialog[open]")) return;
  if (e.key === "F3" && findBar.isOpen) {
    e.preventDefault();
    if (e.shiftKey) findBar.previous();
    else findBar.next();
    return;
  }
  if (
    !e.defaultPrevented &&
    e.altKey &&
    e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.target.closest?.("input, textarea, select")
  ) {
    if (e.code === "BracketLeft" || e.key === "[" || e.key === "{") {
      const st = currentFoldState();
      if (st.foldable) {
        if (st.canCollapse) foldActive("collapse");
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.code === "BracketRight" || e.key === "]" || e.key === "}") {
      const st = currentFoldState();
      if (st.foldable) {
        if (st.canExpand) foldActive("expand");
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
  }
  if (!(e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  if (
    !e.defaultPrevented &&
    !e.altKey &&
    (key === "z" || (key === "y" && !e.shiftKey)) &&
    indexView.applies(active) &&
    active.mode !== "source" &&
    !active.preview &&
    !active.generated &&
    !e.target.closest?.(
      "input, textarea, select, [contenteditable], .cm-editor",
    )
  ) {
    e.preventDefault();
    e.stopPropagation();
    indexView.history(key === "y" || e.shiftKey ? "redo" : "undo");
    return;
  }
  // Ctrl+Shift+F: search the library, file names and note text.
  if (key === "f" && e.shiftKey && !e.altKey) {
    e.preventDefault();
    if (!settings.sidebar) changeSettings({ sidebar: true });
    const selected = window.getSelection()?.toString().trim();
    focusSearch(
      selected && !selected.includes("\n") && selected.length <= 100
        ? selected
        : "",
    );
    return;
  }
  // Ctrl+F in the editor opens CodeMirror's search (it handles the key first);
  // anywhere else it searches the rendered note.
  if (key === "f" && !e.shiftKey && !e.altKey) {
    if (e.defaultPrevented || e.target.closest?.("#editor")) return;
    const doc = activeNote();
    if (!doc || doc.mode === "source") return;
    e.preventDefault();
    // Edit mode: find in the editor, with replace.
    if (richActive(doc)) return richEditor.find("");
    findBar.open();
    return;
  }
  const cmd = {
    o: e.shiftKey ? "folder" : "open",
    s: e.shiftKey ? "saveAs" : "save",
    n: "new",
    t: !e.shiftKey && !e.altKey ? "newTab" : null,
    r: "refresh",
    1: "read",
    2: "edit",
    3: "source",
  }[key];
  if (cmd) {
    e.preventDefault();
    run(commands[cmd])();
  } else if (key === "w") {
    e.preventDefault();
    run(() => closeTab(active))();
  } else if (["+", "=", "-", "0"].includes(key)) {
    e.preventDefault();
    zoom(key === "0" ? 0 : key === "-" ? -10 : 10);
  }
});
// A non-passive wheel listener makes every wheel notch wait for the page's
// main thread (hit-testing a long, formula-heavy note), so scrolling stutters.
// The desktop app gets Ctrl+wheel from Electron instead ("zoom-changed" →
// zoomIn/zoomOut commands); only the browser demo listens here.
if (!api)
  document.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        zoom(e.deltaY < 0 ? 10 : -10);
      }
    },
    { passive: false },
  );
window.addEventListener("focus", () => run(() => checkDisk())());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) run(() => checkDisk())();
});
window.addEventListener("beforeunload", () => {
  run(flushSession)();
});
async function untouchedLegacyWelcome(entry) {
  if (
    entry.document ||
    // The legacy welcome file name is stored data: match it untranslated.
    entry.name !== "欢迎.md" || // i18n-ignore
    typeof entry.content !== "string" ||
    typeof entry.draft === "string"
  )
    return false;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(entry.content),
  );
  const hash = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return (
    hash === "fd9154e2926f7061c527b3d33011588e02f70e5b2137fdff7333b49fe28521b3"
  );
}
// Code rendered before highlight.js loaded is plain; re-render such notes once.
onHighlighterReady(() => {
  for (const t of tabs) if (mayContainCode(t.text)) t.htmlText = null;
  const doc = activeNote();
  if (doc && mayContainCode(doc.text)) render(true);
});
// Warm the preview path while the app is idle: the first link preview or
// backlink card otherwise waited for KaTeX, the highlighter and a cold first
// render (about 0.5 s together on a long note with formulas).
(window.requestIdleCallback || ((fn) => setTimeout(fn, 1500)))(
  () =>
    Promise.all([loadMath(), loadHighlighter()])
      .then(() =>
        renderMarkdown(
          [
            "$x^2$ and **b** [c](d.md)",
            "",
            "```js",
            "const e = 1;",
            "```",
          ].join("\n"),
        ),
      )
      .catch(() => {}),
  { timeout: 4000 },
);
if (api) {
  api.on("open", (docs) => docs.forEach((file) => add(file)));
  api.on("disk", () => run(() => checkDisk())());
  api.on("library", () => {
    indexView.invalidate("library");
    run(refreshLibrary)();
    scheduleBreadcrumb();
  });
  api.on("links", () => {
    indexView.invalidate("links");
    backlinks?.invalidate();
    researchText();
    scheduleBreadcrumb();
  });
  api.on("names", () => researchText());
  api.on("command", (cmd) => run(commands[cmd] || (() => {}))());
  api.on("window", showWindowState);
  api.windowState?.().then(showWindowState, () => {});
  run(async () => {
    const boot = await api.ready();
    // Changes made while booting (e.g. zoom) stay underneath the stored values.
    settings = normalizeSettings({ ...settings, ...boot.settings });
    applySettings();
    for (const entry of boot.restored || []) {
      if (entry.kind === "start") continue;
      // Retire only the exact unedited app-generated welcome. Never alter a user document.
      if (await untouchedLegacyWelcome(entry)) continue;
      const initial = entry.generated
        ? {
            name: entry.generated.name,
            path: entry.generated.path,
            text: `# ${entry.generated.name}\n`,
            generated: {
              folderId: entry.generated.id,
              name: entry.generated.name,
              path: entry.generated.path,
            },
          }
        : entry.document || { name: entry.name, text: entry.content || "" };
      const doc = add(initial, { activate: false });
      if (!doc) break;
      doc.id = entry.id || doc.id;
      Object.assign(doc, {
        mode: ["read", "edit", "source"].includes(entry.mode)
          ? entry.mode
          : "read",
        pane: entry.pane || "preview",
        groupId: typeof entry.groupId === "string" ? entry.groupId : null,
        anchor: entry.anchor || doc.anchor,
        folds: entry.folds || [],
        details: Array.isArray(entry.details) ? entry.details : null,
      });
      if (typeof entry.draft === "string") {
        doc.text = entry.draft;
        doc.base = entry.base || "";
        doc.version = entry.version || doc.version;
        if (entry.document && entry.document.text !== doc.base)
          doc.conflict = {
            text: entry.document.text,
            version: entry.document.version,
          };
      }
    }
    roots.push(...(boot.roots || []));
    if (roots.length) await renderTree();
    for (const file of boot.incoming || []) add(file, { activate: false });
    if (tabs.length)
      activateTab(
        tabs.find((t) => t.path === boot.active || t.id === boot.active) ||
          tabs.at(-1),
        { revealGroup: false },
      );
    else showHome();
  })();
} else {
  applySettings();
  showHome();
}
