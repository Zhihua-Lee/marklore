import { t } from "../desktop/i18n.mjs";
import { MATH } from "../desktop/snippet.mjs";
import { excludedBy } from "../desktop/excluded.mjs";
import { renderMarkdown, loadMath, mayContainMath } from "./markdown.js";
import { movedPathOf } from "../desktop/link-rewrite.mjs";
import { icon } from "./icons.js";
import {
  animateFold,
  finishFoldMotion,
  shouldAnimateFold,
  toggleDetailsFold,
} from "./fold-motion.js";
import { clipped, wireTreeTip } from "./tree-tip.js";
import { attach as attachAutoscroll } from "./drag-autoscroll.js";
import { isIndexName } from "../desktop/folder-index.mjs";
import {
  fileMatches,
  baseName,
  plainTitle,
  leadingHeading,
  safeFileName,
  safeBase,
  setNoteName,
  NOTE_EXTENSION,
} from "../desktop/note-names.mjs";
import {
  askCreateIndex,
  askLinks,
  askRepair,
  askUnify,
  pickFolder,
} from "./tree-dialogs.js";
// Folder browser: lazily loaded tree, current-folder following and search
// (file names in the folders shown, and the text of the library's notes).

// A search snippet as Markdown for the (sanitizing) renderer: its text with
// punctuation escaped, formulas kept, and the hits in <mark>. A hit inside a
// formula marks the whole formula, which KaTeX could not split.
export function snippetMarkdown(snippet) {
  const text = snippet.map(([part]) => part).join("");
  const math = [...text.matchAll(MATH)].map((m) => [
    m.index,
    m.index + m[0].length,
  ]);
  const marks = [];
  let at = 0;
  for (const [part, hit] of snippet) {
    if (hit) {
      let a = at,
        b = at + part.length;
      for (const [c, d] of math)
        if (a < d && b > c) {
          a = Math.min(a, c);
          b = Math.max(b, d);
        }
      if (marks.length && a <= marks.at(-1)[1])
        marks.at(-1)[1] = Math.max(marks.at(-1)[1], b);
      else marks.push([a, b]);
    }
    at += part.length;
  }
  const escape = (s) => s.replace(/[!-/:-@[-`{-~]/g, "\\$&");
  // Text between from and to: formulas verbatim, the rest escaped.
  const plain = (from, to) => {
    let out = "",
      i = from;
    for (const [c, d] of math) {
      if (d <= from || c >= to) continue;
      out +=
        escape(text.slice(i, Math.max(i, c))) +
        text.slice(Math.max(c, i), Math.min(d, to));
      i = Math.min(d, to);
    }
    return out + escape(text.slice(i, to));
  };
  let out = "",
    i = 0;
  for (const [a, b] of marks) {
    out += plain(i, a) + "<mark>" + plain(a, b) + "</mark>";
    i = b;
  }
  return out + plain(i, text.length);
}
// Notes with sub-pages the reader folded (by path), kept across rebuilds.
const closedPages = new Set();
// Hits listed under a search result (main sends one more, for the title's
// own line, which is left out).
const SHOWN_HITS = 3;
export function createLibrary({
  api,
  roots,
  getActive,
  getSettings,
  add,
  run,
  report,
  changed,
  openResult,
  openFolderView = null,
  // Whether a note (by path) is open with unsaved changes.
  isUnsaved = () => false,
  // Open notes at or under a path that have unsaved changes (names).
  unsavedUnder = () => [],
  // Notes renamed or moved on disk by the tree: [{ id, path, name }].
  renamed = () => {},
  // Paths of open notes with unsaved changes (never written under them).
  drafts = () => [],
  // Before `renamed`: what a rename, move or undo did to notes open with
  // unsaved changes, for their drafts: { moves, links, drafts: [{ path,
  // ops }] }. Returns how many drafts changed.
  patchDrafts = () => 0,
  // Open notes with unsaved changes whose links these moves would change:
  // [{ path, name, links }].
  draftLinks = () => [],
  // A repair to apply to an open draft ({ path, kind, ... }, note-repair).
  repaired = () => {},
  // A note or folder went to the Recycle Bin: close its tabs.
  trashed = () => {},
  copyLink = () => {},
  changeSettings = () => {},
  // A note just created in the tree: open it for writing.
  openNew = (doc) => add(doc),
  // What a note created in the tree starts with (by its file name).
  newNoteText = () => "",
}) {
  const $ = (s) => document.querySelector(s);
  let currentFolder = null;
  let folderEpoch = 0;
  let treeEpoch = 0;
  let searchTimer,
    searchEpoch = 0;
  const within = (p, folder) => {
    const a = p.toLowerCase().replace(/[\\/]+$/, ""),
      b = folder.toLowerCase().replace(/[\\/]+$/, "");
    return a === b || a.startsWith(b + "\\") || a.startsWith(b + "/");
  };
  const samePath = (a, b) =>
    a.toLowerCase().replace(/[\\/]+$/, "") ===
    b.toLowerCase().replace(/[\\/]+$/, "");
  const inLibrary = (folder) =>
    roots.some((root) => within(folder.path, root.path));
  // What the reader opened in the tree, kept across every rebuild (a
  // refresh, a change on disk, a rename or move, a search cleared): the
  // folders open (by path, lower case), and the library folders folded
  // (open unless the reader folded them).
  const expanded = new Set();
  const foldedRoots = new Set();
  const pathKey = (p) => p.toLowerCase().replace(/[\\/]+$/, "");
  // Notes' names (their leading headings) as the tree last listed them, for
  // naming search results alike.
  const noteTitles = new Map();
  const titleKey = (p) => String(p).toLowerCase().replace(/\\/g, "/");
  // The tree's place when a search replaced it: scroll and focused row.
  let treePlace = null;
  async function openFolder() {
    if (!api) return report(t("请运行桌面版以访问文件夹"));
    const root = await api.pickFolder(getActive()?.fileId || null);
    if (root) await addRoot(root);
  }
  async function addRoot(root) {
    if (roots.some((r) => samePath(r.path, root.path))) return;
    roots.push(root);
    await refresh();
    changed();
  }
  // The open note's folder heads the tree only when the library does not
  // hold it; a folder inside the library is shown where it is.
  function outsideFolder() {
    return currentFolder && !inLibrary(currentFolder) ? currentFolder : null;
  }
  function browsingRoots() {
    const outside = outsideFolder();
    return outside ? [outside, ...roots] : roots;
  }
  // A folder the reader focused (聚焦此文件夹): the tree shows only its
  // entries, under a row naming it that leads back. Search still covers the
  // whole library. Kept until left, for this run of the app.
  let focusedFolder = null;
  function focusHeader() {
    let head = $("#tree-focus");
    if (!head) {
      head = element("button", "tree-focus");
      head.id = "tree-focus";
      head.type = "button";
      head.addEventListener("click", run(unfocusFolder));
      head.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          treeRows()[0]?.focus();
        }
      });
      $("#tree").before(head);
    }
    return head;
  }
  async function focusFolder(details) {
    focusedFolder = {
      id: details.dataset.id,
      name: details.dataset.name,
      path: details.dataset.path,
    };
    const head = focusHeader();
    head.hidden = false;
    head.replaceChildren(
      element("span", "tree-focus-name", focusedFolder.name),
    );
    head.setAttribute(
      "aria-label",
      t("返回整个笔记库（当前聚焦：{name}）", { name: focusedFolder.name }),
    );
    $("#tree").dataset.focused = "";
    treePlace = null;
    await renderTree();
    markCurrentFile();
    $("#tree").scrollTop = 0;
    head.focus();
  }
  async function unfocusFolder() {
    if (!focusedFolder) return;
    const left = focusedFolder.path;
    focusedFolder = null;
    if ($("#tree-focus")) $("#tree-focus").hidden = true;
    delete $("#tree").dataset.focused;
    await renderTree();
    markCurrentFile();
    // Back where the reader was: on the folder they had focused.
    const details = await revealFolder(left);
    details?.querySelector(":scope > summary")?.focus();
  }
  function markCurrentFile() {
    const current = getActive()?.path?.toLowerCase();
    for (const button of $("#tree").querySelectorAll(
      ".file, .text-note-name",
    )) {
      const path = button.dataset.path ?? button.title;
      if (current && path.toLowerCase() === current)
        button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
  }
  async function followCurrentFolder() {
    const doc = getActive(),
      epoch = ++folderEpoch;
    if (!doc?.fileId || !api?.currentFolder) return;
    const folder = await api.currentFolder(doc.fileId);
    if (epoch !== folderEpoch || getActive() !== doc || !getSettings().sidebar)
      return;
    // A search in progress stays: the reader is going through its results.
    if ($("#file-filter").value.trim()) {
      currentFolder = folder;
      markCurrentFile();
      return;
    }
    const before = outsideFolder()?.path;
    currentFolder = folder;
    // Only a change of the folder shown on top rebuilds the tree.
    if (before !== outsideFolder()?.path) {
      $("#file-filter").value = "";
      ++searchEpoch;
      clearTimeout(searchTimer);
      await refresh();
      if (epoch !== folderEpoch) return;
    }
    await revealFolder(folder.path);
    if (epoch !== folderEpoch) return;
    markCurrentFile();
    const current = $("#tree").querySelector('[aria-current="page"]');
    // A note under a folded sub-page: unfold the pages above it.
    for (let page = current?.closest(".page.closed"); page;) {
      if (page.reveal) page.reveal();
      else page.querySelector(":scope > .page-row > .page-twisty").click();
      page = page.parentElement.closest(".page.closed");
    }
    current?.scrollIntoView({ block: "nearest" });
  }
  // A folder shown and focused in the tree, opened down to it (a folder
  // entry of an index with no index of its own). False when the library
  // does not hold it.
  async function revealPath(target) {
    const filter = $("#file-filter");
    if (filter.value.trim()) {
      filter.value = "";
      ++searchEpoch;
      await showTree();
    }
    const details = await revealFolder(target);
    if (!details) return false;
    const summary = details.querySelector(":scope > summary");
    summary.scrollIntoView({ block: "nearest" });
    summary.focus();
    return true;
  }
  // Open the folders down to this one (each loads its entries first).
  async function revealFolder(target) {
    if (focusedFolder && !within(target, focusedFolder.path))
      await unfocusFolder();
    const tops = [...$("#tree").children].filter(
      (el) => el.matches("details.folder") && within(target, el.dataset.path),
    );
    let details = tops.sort(
      (a, b) => b.dataset.path.length - a.dataset.path.length,
    )[0];
    while (details) {
      await details.load();
      if (samePath(details.dataset.path, target)) return details;
      const parent = details;
      details = [...parent.querySelectorAll("details.folder")].find(
        (el) =>
          el.parentElement.closest("details.folder") === parent &&
          within(target, el.dataset.path),
      );
      details?.closest(".tree-unlisted-entries[hidden]")?.reveal();
    }
    return null;
  }
  // open: folder paths to reopen, so a rebuild keeps what the reader expanded.
  // Folders left out of search and backlinks (Settings; right-click a folder).
  const excludedNow = () => excludedBy(getSettings().searchExclude || []);
  function markExcluded(details, isExcluded) {
    const summary = details.querySelector(":scope > summary");
    const on = isExcluded(details.dataset.path);
    details.classList.toggle("excluded", on);
    if (on) summary.dataset.excluded = t("不参与搜索");
    else delete summary.dataset.excluded;
  }
  // The settings changed: mark the folders shown again.
  function showExcluded() {
    const isExcluded = excludedNow();
    for (const details of $("#tree").querySelectorAll("details.folder"))
      markExcluded(details, isExcluded);
  }
  // A folder's entries. In a folder with an index file (desktop/
  // folder-index.mjs) they come in the index's order, a note listed under
  // another showing as its sub-item (depth), and those the index does not
  // list after a quiet separator; dragging rewrites the index (a folder
  // without one is asked to start one first).
  // Entries on disk that the folder's index does not list: one closed row
  // with their count, opened on a click and remembered for the folder.
  const openUnlisted = new Set();
  function unlistedGroup(details, count) {
    const key = pathKey(details.dataset.path);
    const toggle = element("button", "tree-unlisted");
    toggle.type = "button";
    toggle.append(
      element("span", "tree-unlisted-name", t("未列入目录")),
      element("span", "tree-count", String(count)),
    );
    toggle.setAttribute("aria-label", t("未列入目录（{count}）", { count }));
    const entries = element("div", "tree-unlisted-entries");
    entries.setAttribute("role", "group");
    const fold = (open, { animate = false } = {}) => {
      finishFoldMotion(entries);
      const wasOpen = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(open));
      if (open) openUnlisted.add(key);
      else openUnlisted.delete(key);
      if (!animate || wasOpen === open || !shouldAnimateFold()) {
        entries.hidden = !open;
        return;
      }
      const tree = $("#tree");
      const anchorTop = tree
        ? toggle.getBoundingClientRect().top - tree.getBoundingClientRect().top
        : null;
      if (open) {
        entries.hidden = false;
        const naturalH = entries.getBoundingClientRect().height;
        animateFold({
          key: entries,
          clipEl: entries,
          fadeEls: [entries],
          clipXVisible: true,
          expanded: true,
          collapsedH: 0,
          naturalH,
          scroller: tree,
          anchor: toggle,
          anchorTop,
        });
      } else {
        const naturalH = entries.getBoundingClientRect().height;
        animateFold({
          key: entries,
          clipEl: entries,
          fadeEls: [entries],
          clipXVisible: true,
          expanded: false,
          collapsedH: 0,
          naturalH,
          scroller: tree,
          anchor: toggle,
          anchorTop,
          onDone: () => {
            entries.hidden = true;
          },
        });
      }
    };
    toggle.onclick = () =>
      fold(toggle.getAttribute("aria-expanded") !== "true", { animate: true });
    entries.reveal = () => fold(true, { animate: false });
    fold(openUnlisted.has(key));
    return [toggle, entries];
  }
  // How many entries each folder had when last listed (by path, lower
  // case): shown on its row while closed, never read for it.
  const knownCounts = new Map();
  async function fillFolder(details, entry, children) {
    const indexFile = children.find((child) => child.index);
    const entryCount = children.filter((child) => !child.index).length;
    knownCounts.set(pathKey(details.dataset.path), entryCount);
    details.firstChild.dataset.count = String(entryCount);
    if (indexFile) showIndexButton(details, indexFile.path);
    else {
      delete details.dataset.index;
      if (
        details.classList.contains("root") &&
        !details.classList.contains("outside") &&
        openFolderView
      ) {
        showRootContentsButton(details);
      } else {
        details
          .querySelector(":scope > summary > .folder-index-open")
          ?.remove();
      }
    }
    for (const child of children)
      if (child.title && !child.index && child.path)
        noteTitles.set(titleKey(child.path), child.title);
    const stack = [{ depth: -1, box: details }];
    let separated = false,
      unlisted = null;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      const depth = child.listed ? child.depth : 0;
      while (stack.length > 1 && stack.at(-1).depth >= depth) stack.pop();
      if (indexFile && !child.listed && !child.index && !separated) {
        separated = true;
        unlisted = unlistedGroup(
          details,
          children.slice(i).filter((c) => !c.listed && !c.index).length,
        );
        stack.at(-1).box.append(...unlisted);
      }
      const box = unlisted && !child.listed ? unlisted[1] : stack.at(-1).box;
      if (child.directory) {
        const folder = await branch(child);
        draggable(folder.firstChild, entry, child, indexFile);
        box.append(folder);
        continue;
      }
      const b = document.createElement("button");
      b.className = "file";
      b.dataset.name = child.name;
      b.dataset.path = child.path;
      // A note is shown by its name (its leading heading), its file in the
      // tooltip; a file named otherwise is unified from the row's menu or
      // the index page, with no mark in the tree. An index file, and a note
      // without a heading, by the file name.
      const title = child.index ? null : child.title;
      if (title) {
        b.dataset.title = title;
        if (child.heading) b.dataset.heading = child.heading;
        if (!fileMatches(title, child.name)) b.dataset.mismatch = "";
      }
      b.append(element("span", "file-title", title || child.name));
      // An index with entries whose note is gone: how many, in a small
      // danger count (repaired on the index page or from the row's menu).
      if (child.missing) {
        b.dataset.missing = t("{count} 项不存在", { count: child.missing });
        const count = element("span", "tree-missing", String(child.missing));
        count.dataset.tip = t("{count} 项不存在，打开目录页修复", {
          count: child.missing,
        });
        count.setAttribute("aria-label", count.dataset.tip);
        b.append(count);
      }
      b.onclick = run(async () =>
        add(await api.openChild(entry.id, child.name)),
      );
      draggable(b, entry, child, indexFile);
      const next = children[i + 1];
      if (!(next?.listed && child.listed && next.depth > depth)) {
        box.append(b);
        continue;
      }
      // Sub-pages: under the note, folded like a folder.
      const page = element("div", "page");
      const row = element("div", "page-row");
      let subPages = 0;
      for (let j = i + 1; j < children.length; j++) {
        if (!children[j].listed || children[j].depth <= depth) break;
        subPages++;
      }
      row.dataset.count = String(subPages);
      const twisty = element("button", "page-twisty");
      const pages = element("div", "pages");
      pages.setAttribute("role", "group");
      const fold = (closed, { animate = false } = {}) => {
        finishFoldMotion(page);
        const wasClosed = page.classList.contains("closed");
        const shouldAnim =
          animate && wasClosed !== closed && shouldAnimateFold();
        const tree = shouldAnim ? $("#tree") : null;
        const beforeH =
          shouldAnim && closed ? pages.getBoundingClientRect().height : 0;
        const anchorTop =
          shouldAnim && tree
            ? row.getBoundingClientRect().top - tree.getBoundingClientRect().top
            : null;
        page.classList.toggle("closed", closed);
        twisty.setAttribute("aria-expanded", String(!closed));
        if (closed) closedPages.add(child.path);
        else closedPages.delete(child.path);
        if (shouldAnim) {
          const naturalH = closed
            ? beforeH
            : pages.getBoundingClientRect().height;
          animateFold({
            key: page,
            clipEl: pages,
            fadeEls: [pages],
            clipXVisible: true,
            expanded: !closed,
            collapsedH: 0,
            naturalH,
            scroller: tree,
            anchor: row,
            anchorTop,
          });
        }
      };
      twisty.setAttribute(
        "aria-label",
        t("展开或折叠 {name} 的子页", { name: child.name }),
      );
      twisty.onclick = () =>
        fold(!page.classList.contains("closed"), { animate: true });
      page.reveal = () => fold(false, { animate: false });
      fold(closedPages.has(child.path));
      row.append(twisty, b);
      page.append(row, pages);
      box.append(page);
      stack.push({ depth, box: pages });
    }
  }
  // Dragging in the tree. A drop before or after an entry of the same
  // folder reorders it in the folder's index; in the middle of a note, it
  // becomes that note's child page; in the middle of a folder (or on a
  // library folder), it moves there. A folder without an index is asked to
  // start one before its first reordering.
  const DRAG_TYPE = "application/x-marklore-tree";
  let dragging = null;
  const placeOf = (event, target, child, sortable) => {
    const box = target.getBoundingClientRect();
    const y = (event.clientY - box.top) / box.height;
    if (child.directory) {
      if (!sortable) return "move";
      return y < 0.25 ? "before" : y > 0.75 ? "after" : "move";
    }
    // Only notes nest: a folder goes before or after a note.
    if (dragging?.directory) return y < 0.5 ? "before" : "after";
    return y < 0.3 ? "before" : y > 0.7 ? "after" : "into";
  };
  // Whether the entry being dragged may go there.
  const allowed = (place, entry, child) => {
    if (!dragging) return false;
    if (place === "move")
      return (
        !samePath(dragging.folderPath, child.path) &&
        !within(child.path, dragging.path)
      );
    return dragging.folder === entry?.id && dragging.name !== child.name;
  };
  const clearDrop = () => {
    for (const el of $("#tree").querySelectorAll(".drop-target")) {
      el.classList.remove("drop-target");
      delete el.dataset.drop;
    }
  };
  // Drops on a row: reorder (in its folder `entry`), and for a folder's
  // row, moving into it. The tree finds the row itself (dropTargets): a
  // drop on a row's arrow, its indent or the gap beside it counts for it.
  function dropZone(target, entry, child, sortable) {
    target.classList.add("drop-row");
    target.dropZone = { entry, child, sortable };
  }
  // Where a drop at the pointer goes: { row, place } or null.
  function dropAt(event) {
    const tree = $("#tree");
    let row = event.target.closest?.(".drop-row") || null;
    if (!row)
      row =
        event.target
          .closest?.(".page-row")
          ?.querySelector(":scope > .drop-row") || null;
    // Between rows (an indent, a separator line): the row at that height.
    if (!row && tree.contains(event.target))
      row =
        [...tree.querySelectorAll(".drop-row")].find((el) => {
          if (!el.getClientRects().length) return false;
          const box = el.getBoundingClientRect();
          return event.clientY >= box.top && event.clientY < box.bottom;
        }) || null;
    if (!row?.dropZone || !row.isConnected) return null;
    const { entry, child, sortable } = row.dropZone;
    const place = placeOf(event, row, child, sortable);
    if (place !== "move" && !sortable) return null;
    return allowed(place, entry, child) ? { row, place } : null;
  }
  // A rebuild asked for while an entry is being dragged waits for its end
  // (the rows under the pointer stay the ones it is dragged over).
  let rebuildAfterDrag = false;
  function endDrag() {
    dragging = null;
    clearDrop();
    if (!rebuildAfterDrag) return;
    rebuildAfterDrag = false;
    run(refresh)();
  }
  {
    const tree = $("#tree");
    // The tree scrolls while something is dragged near its edges.
    attachAutoscroll(tree);
    tree.addEventListener("dragover", (event) => {
      if (!dragging) return;
      const found = dropAt(event);
      if (!found) {
        clearDrop();
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const { row, place } = found;
      if (row.dataset.drop === place) return;
      clearDrop();
      row.classList.add("drop-target");
      row.dataset.drop = place;
    });
    tree.addEventListener("dragleave", (event) => {
      if (!tree.contains(event.relatedTarget)) clearDrop();
    });
    tree.addEventListener("drop", (event) => {
      if (!dragging) return;
      const found = dropAt(event);
      if (!found) return;
      event.preventDefault();
      const moved = dragging;
      const { row, place } = found;
      const { entry, child } = row.dropZone;
      rebuildAfterDrag = false;
      endDrag();
      if (place === "move") run(() => moveEntry(moved, child.path))();
      else
        run(() =>
          reorder(folderInfoOf(entry), moved.name, child.name, place),
        )();
    });
  }
  function draggable(target, entry, child, indexFile) {
    if (child.index) {
      target.dataset.indexFile = "";
      return;
    }
    target.dataset.indexName = child.name;
    target.dataset.listed = String(Boolean(child.listed));
    target.draggable = true;
    target.addEventListener("dragstart", (event) => {
      dragging = {
        folder: entry.id,
        folderPath: entry.path,
        name: child.name,
        path: child.path,
        directory: Boolean(child.directory),
      };
      event.dataTransfer.setData(DRAG_TYPE, child.name);
      event.dataTransfer.effectAllowed = "move";
    });
    target.addEventListener("dragend", endDrag);
    // Reordering onto the index's entries (any entry, in a folder that has
    // no index yet); a folder's row also takes moves into it.
    const sortable = indexFile ? Boolean(child.listed) : true;
    if (sortable || child.directory) dropZone(target, entry, child, sortable);
  }
  // A folder of the tree as the operations need it.
  const folderInfoOf = (entry) => {
    const details = [...$("#tree").querySelectorAll("details.folder")].find(
      (el) => el.dataset.id === entry.id,
    );
    return {
      id: entry.id,
      path: entry.path ?? details?.dataset.path,
      name: entry.name ?? details?.dataset.name,
      index: details?.dataset.index || null,
    };
  };
  const folderInfo = (details) => ({
    id: details.dataset.id,
    path: details.dataset.path,
    name: details.dataset.name,
    index: details.dataset.index || null,
  });
  // The folder's index, started on the reader's word when it has none.
  // Returns its path, or null.
  async function ensureIndex(folder) {
    if (folder.index) return folder.index;
    if (!(await askCreateIndex(folder.name))) return null;
    const made = await api.createIndex(folder.id);
    await refresh();
    return made.path;
  }
  // An index open with unsaved changes is not rewritten under them.
  function indexBusy(index, message) {
    if (!isUnsaved(index)) return false;
    report(message(index.split(/[\\/]/).pop()));
    return true;
  }
  async function reorder(folder, name, target, place) {
    const index = await ensureIndex(folder);
    if (!index) return;
    if (
      indexBusy(index, (name) =>
        t("{name} 有未保存的修改，请先保存，再在文件树中拖动排序", { name }),
      )
    )
      return;
    if (!api.reorderIndex) return;
    await api.reorderIndex(folder.id, { name, target, place });
    await refresh();
  }
  // The row of this path in the rebuilt tree (its folders load a moment
  // later), focused.
  const rowPath = (el) =>
    el?.matches("summary") ? el.parentElement.dataset.path : el?.dataset.path;
  async function focusRow(path) {
    for (let i = 0; i < 40; i++) {
      const again = [
        ...$("#tree").querySelectorAll("button.file, details.folder > summary"),
      ].find((el) => rowPath(el) === path);
      if (again) return again.focus();
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  // One change of the index from the keyboard (Alt+↑/↓ in a folder without
  // an index, Alt+Shift+←/→): asks for an index first, then focuses the
  // entry again. Returns whether it changed (null: not tried).
  async function changeIndex(folder, op, path) {
    const index = await ensureIndex(folder);
    if (!index) return null;
    if (
      indexBusy(index, (name) =>
        t("{name} 有未保存的修改，请先保存，再调整目录", { name }),
      )
    )
      return null;
    const done = await api.editIndex(folder.id, op);
    await refresh();
    await focusRow(path);
    return Boolean(done);
  }
  // The rows at an entry's level (its row and its siblings'), only those
  // the index lists when it has one.
  function levelOf(item, listedOnly) {
    const own =
      item.matches("summary") || item.parentElement.matches(".page-row")
        ? item.parentElement.closest("details, .page")
        : item;
    return [...own.parentElement.children]
      .map((el) =>
        el.matches(".page")
          ? el.querySelector(".file")
          : el.matches("details")
            ? el.firstChild
            : // The folder's own name is not one of its entries.
              el.matches("summary")
              ? null
              : el,
      )
      .filter(
        (el) =>
          el?.dataset.indexName &&
          (!listedOnly || el.dataset.listed === "true"),
      );
  }
  const unlistedMessage = (name) =>
    t("“{name}”未列入目录，请先把它拖进目录", { name });
  // Where a path is in its library, for people: the library's name and
  // the path inside it, never the drive path.
  function libraryPath(path) {
    const root = browsingRoots()
      .filter((r) => within(path, r.path))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (!root) return path.split(/[\\/]/).pop();
    const inside = path.slice(root.path.replace(/[\\/]+$/, "").length);
    return (root.name + inside).replace(/\\/g, "/");
  }
  // A row cut short: its full title and where it is, on hover or focus. A
  // folder whose index names it otherwise shows that name too.
  wireTreeTip({
    tree: $("#tree"),
    describe: (el) => {
      if (el.matches(".tree-missing"))
        return { anchor: el, title: el.dataset.tip };
      if (el.matches("button.file")) {
        const text = el.querySelector(".file-title");
        if (!text || !clipped(text)) return null;
        return {
          anchor: el,
          title: text.textContent,
          path: libraryPath(el.dataset.path),
        };
      }
      const details = el.parentElement;
      if (!clipped(el) && !el.dataset.title) return null;
      return {
        anchor: el,
        title: el.dataset.title || details.dataset.name,
        path: libraryPath(details.dataset.path),
      };
    },
  });
  // Alt+↑/↓ on a listed entry: the same move by keyboard, past the entry
  // before or after it at its level.
  $("#tree").addEventListener("keydown", (event) => {
    if (!event.altKey || event.shiftKey || !/^Arrow(Up|Down)$/.test(event.key))
      return;
    const item = event.target.closest?.("[data-index-name]");
    if (!item) return;
    const up = event.key === "ArrowUp";
    const folderEl = folderOf(
      item.matches("summary") ? item.parentElement.parentElement : item,
    );
    if (!folderEl) return;
    const indexed = Boolean(folderEl.dataset.index);
    if (indexed && item.dataset.listed !== "true") {
      event.preventDefault();
      report(unlistedMessage(item.dataset.indexName));
      return;
    }
    const level = levelOf(item, indexed);
    const at = level.indexOf(item);
    const other = level[at + (up ? -1 : 1)];
    // Nothing to pass: nothing is asked or written.
    if (at < 0 || !other) return;
    event.preventDefault();
    // A folder without an index: start one, then move.
    if (!indexed) {
      run(() =>
        changeIndex(
          folderInfo(folderEl),
          { kind: "shift", ref: item.dataset.indexName, step: up ? -1 : 1 },
          rowPath(item),
        ),
      )();
      return;
    }
    run(async () => {
      await reorder(
        folderInfo(folderEl),
        item.dataset.indexName,
        other.dataset.indexName,
        up ? "before" : "after",
      );
      await focusRow(rowPath(item));
    })();
  });
  // Alt+Shift+→ makes a note the child page of the note above it, Alt+Shift+←
  // takes it a level up (Tab stays the way through the tree).
  $("#tree").addEventListener("keydown", (event) => {
    if (
      !event.altKey ||
      !event.shiftKey ||
      !/^Arrow(Left|Right)$/.test(event.key)
    )
      return;
    const item = event.target.closest?.("#tree button.file[data-index-name]");
    if (!item) return;
    event.preventDefault();
    const indent = event.key === "ArrowRight";
    const folderEl = folderOf(item);
    if (folderEl.dataset.index && item.dataset.listed !== "true")
      return report(unlistedMessage(item.dataset.indexName));
    // Without an index every entry is at the top: a move that cannot
    // happen is said at once, without asking to start an index.
    if (!folderEl.dataset.index) {
      if (!indent) return report(t("已在最上一层"));
      const level = levelOf(item, false);
      const above = level[level.indexOf(item) - 1];
      if (!above?.matches("button.file"))
        return report(t("上面没有可作为上级的笔记"));
    }
    run(async () => {
      const changed = await changeIndex(
        folderInfo(folderOf(item)),
        { kind: indent ? "indent" : "outdent", ref: item.dataset.indexName },
        rowPath(item),
      );
      if (changed === false)
        report(indent ? t("上面没有可作为上级的笔记") : t("已在最上一层"));
    })();
  });
  async function branch(entry, { root = false, outside = false } = {}) {
    const details = document.createElement("details");
    details.className = "folder";
    if (root) details.classList.add("root");
    if (outside) details.classList.add("outside");
    details.dataset.path = entry.path;
    details.dataset.id = entry.id;
    details.dataset.name = entry.name;
    const summary = document.createElement("summary");
    summary.textContent = entry.name;
    // Its index's title, when named otherwise, in the row's tooltip.
    if (entry.title && entry.title !== entry.name)
      summary.dataset.title = entry.title;
    const known = knownCounts.get(pathKey(entry.path));
    if (known != null && !outside) summary.dataset.count = String(known);
    details.append(summary);
    markExcluded(details, excludedNow());
    // A folder with an index file: a button on its row (shown on hover and
    // keyboard focus) opens the index in a tab of its own. A library root
    // without an index gets the same button opening a generated contents view.
    if (entry.index) showIndexButton(details, entry.index);
    else {
      if (root && !outside && openFolderView) showRootContentsButton(details);
      if (api?.folderIndex)
        summary.addEventListener("pointerenter", () => findIndex(details), {
          once: true,
        });
    }
    // Entries load once, when the folder is first opened.
    let loading = null;
    let loaded = false;
    const load = () =>
      (loading ??= (async () => {
        await fillFolder(details, entry, await api.list(entry.id));
        loaded = true;
        markCurrentFile();
      })().catch((e) => {
        loading = null;
        throw e;
      }));
    const key = pathKey(entry.path);
    const syncFolderState = (isOpen) => {
      if (!details.isConnected) return;
      if (details.classList.contains("root")) {
        if (isOpen) foldedRoots.delete(key);
        else foldedRoots.add(key);
      } else if (isOpen) expanded.add(key);
      else expanded.delete(key);
    };
    const toggleFolder = async (targetOpen, { animate = true } = {}) => {
      const tree = $("#tree");
      if (!animate || !shouldAnimateFold()) {
        details.removeAttribute("data-fold-closing");
        details.open = targetOpen;
        return;
      }
      if (!targetOpen || loaded) {
        toggleDetailsFold(details, targetOpen, {
          scroller: tree,
          onStateChange: (_el, isOpen) => syncFolderState(isOpen),
        });
        return;
      }
      finishFoldMotion(details);
      const closedH = details.getBoundingClientRect().height;
      const anchorTop = tree
        ? summary.getBoundingClientRect().top - tree.getBoundingClientRect().top
        : null;
      details.removeAttribute("data-fold-closing");
      details.open = true;
      await load().catch(() => {});
      if (!details.isConnected || !details.open) return;
      const naturalH = details.getBoundingClientRect().height;
      const fadeEls = [...details.children].filter((c) => c !== summary);
      animateFold({
        key: details,
        clipEl: details,
        fadeEls,
        expanded: true,
        collapsedH: closedH,
        naturalH,
        scroller: tree,
        anchor: summary,
        anchorTop,
      });
    };
    details._toggleFolder = toggleFolder;
    summary.addEventListener("click", (event) => {
      if (event.target.closest?.(".folder-index-open, input")) return;
      event.preventDefault();
      const targetOpen = !(
        details.open && !details.hasAttribute("data-fold-closing")
      );
      toggleFolder(targetOpen, { animate: true });
    });
    details.load = async () => {
      finishFoldMotion(details);
      details.removeAttribute("data-fold-closing");
      details.open = true;
      await load();
    };
    details.addEventListener(
      "toggle",
      run(async () => {
        // Remembered for the next rebuild, as the reader left it.
        const isOpen =
          details.open && !details.hasAttribute("data-fold-closing");
        syncFolderState(isOpen);
        if (!details.open) return;
        await load();
        // Open again after a rebuild: the reader's place stays.
        if (restored.delete(details)) return;
        const selected = details.querySelector('[aria-current="page"]');
        if (details.isConnected && selected)
          selected.scrollIntoView({ block: "nearest" });
      }),
    );
    // A folder that was open comes back open and filled, so that the
    // rebuilt tree takes the old one's place in one step.
    if (root ? !foldedRoots.has(key) : expanded.has(key)) {
      details.open = true;
      restored.add(details);
      await load().catch(() => {});
    }
    return details;
  }
  // The folder's index (asked once, when the pointer first comes to its
  // row) and the button that opens it.
  async function findIndex(details) {
    if (details.dataset.index) return;
    const index = await api.folderIndex(details.dataset.id).catch(() => null);
    if (index?.path && !details.dataset.index)
      showIndexButton(details, index.path);
  }
  function ensureFolderOpenButton(details, label) {
    const summary = details.querySelector(":scope > summary");
    let open = summary.querySelector(":scope > .folder-index-open");
    if (!open) {
      open = element("button", "folder-index-open");
      open.type = "button";
      open.innerHTML = icon("outline");
      open.addEventListener("click", (event) => {
        // The folder neither opens nor closes; the contents get their own tab.
        event.preventDefault();
        event.stopPropagation();
        const idxPath = details.dataset.index;
        if (idxPath) {
          run(async () =>
            add(
              await api.openChild(
                details.dataset.id,
                idxPath.split(/[\\/]/).pop(),
              ),
            ),
          )();
        } else if (openFolderView) {
          run(() =>
            openFolderView({
              id: details.dataset.id,
              name: details.dataset.name,
              path: details.dataset.path,
            }),
          )();
        }
      });
      // Enter or Space on the button is the button's, not the folder's.
      open.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      });
      summary.append(open);
    }
    open.setAttribute("aria-label", label);
    open.title = label;
  }
  function showIndexButton(details, indexPath) {
    details.dataset.index = indexPath;
    const name = indexPath.split(/[\\/]/).pop();
    ensureFolderOpenButton(details, t("打开目录（{name}）", { name }));
  }
  function showRootContentsButton(details) {
    delete details.dataset.index;
    ensureFolderOpenButton(details, t("打开目录"));
  }
  // What a tree shows: names, order, open folders. The entries of a closed
  // folder and the current note's mark do not count.
  const shown = (el) =>
    [...el.children]
      .map((c) =>
        // The folder's "open index" button comes when its row is first
        // pointed at: not a change of the tree.
        c.matches("input, .folder-index-open")
          ? ""
          : c.matches("summary")
            ? `<summary|${c.dataset.title || ""}|${c.dataset.note || ""}|${c.textContent}>`
            : c.matches("details:not([open])")
              ? `[${c.className}|${c.dataset.path}|${c.firstChild?.textContent}]`
              : `<${c.tagName}|${c.className}|${c.title}|${c.dataset.path || ""}|${c.dataset.note || ""}|${c.dataset.listed || ""}|${c.children.length ? shown(c) : c.textContent}>`,
      )
      .join("");
  const restored = new WeakSet();
  async function renderTree() {
    if (dragging) {
      rebuildAfterDrag = true;
      return;
    }
    const tree = $("#tree");
    // A folder folded or opened a moment ago (its toggle event not in yet)
    // counts as the reader left it.
    for (const details of tree.querySelectorAll("details.folder")) {
      const key = pathKey(details.dataset.path);
      const isOpen = details.open && !details.hasAttribute("data-fold-closing");
      if (details.classList.contains("root")) {
        if (isOpen) foldedRoots.delete(key);
        else foldedRoots.add(key);
      } else if (isOpen) expanded.add(key);
      else expanded.delete(key);
    }
    const fragment = document.createDocumentFragment(),
      epoch = ++treeEpoch;
    const displayedRoots = focusedFolder ? [focusedFolder] : browsingRoots();
    if (!displayedRoots.length) {
      const empty = document.createElement("div");
      empty.className = "empty-tree";
      empty.innerHTML = `${t("尚未添加文件夹")}<br><button>${t("打开文件夹")}</button>`;
      empty.querySelector("button").onclick = run(openFolder);
      fragment.append(empty);
    }
    for (const root of displayedRoots) {
      const outside = root === outsideFolder();
      const el = await branch(root, { root: true, outside });
      if (root === focusedFolder) {
        // Its entries from the left edge; the row above names it.
        el.classList.add("focus-root");
        if (!el.open) await el.load().catch(() => {});
      }
      el.classList.add("root");
      // A library folder takes notes and folders dropped on its name (the
      // open note's folder outside the library does not).
      if (!outside)
        dropZone(el.firstChild, null, { ...root, directory: true }, false);
      // The open note's folder outside the library: said so beside its name.
      if (outside) {
        el.classList.add("outside");
        el.firstChild.dataset.note = t("不在笔记库中");
      }
      fragment.append(el);
    }
    if (epoch !== treeEpoch) return;
    // A refresh that found nothing new (a note was saved) leaves the tree
    // as it is: no flash, and the focus and a name being typed stay.
    if (tree.querySelector("details.folder") && shown(fragment) === shown(tree))
      return;
    // The row in focus is focused again in the new tree.
    const focused = rowKey(document.activeElement);
    tree.replaceChildren(fragment);
    if (focused) focusKey(focused);
  }
  // A row of the tree as a key that survives a rebuild, and back.
  function rowKey(el) {
    if (!el || !$("#tree").contains(el)) return null;
    if (el.matches("button.file")) return "file|" + pathKey(el.dataset.path);
    const summary = el.closest("details.folder > summary");
    if (summary) return "folder|" + pathKey(summary.parentElement.dataset.path);
    return null;
  }
  function focusKey(key) {
    const [kind, path] = key.split("|");
    const rows =
      kind === "file"
        ? $("#tree").querySelectorAll("button.file")
        : $("#tree").querySelectorAll("details.folder > summary");
    const row = [...rows].find((el) =>
      kind === "file"
        ? pathKey(el.dataset.path) === path
        : pathKey(el.parentElement.dataset.path) === path,
    );
    row?.focus({ preventScroll: true });
    return Boolean(row);
  }
  // Back from a search to the tree: as it was left.
  async function showTree() {
    const place = treePlace;
    treePlace = null;
    await renderTree();
    markCurrentFile();
    if (!place) return;
    $("#tree").scrollTop = place.top;
    if (place.focus) focusKey(place.focus);
  }
  const element = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  };
  const info = (text) => element("p", "search-info", text);
  // The words in a name, marked (case-insensitive).
  function markWords(text, terms) {
    const lower = text.toLowerCase(),
      ranges = [];
    for (const term of terms)
      for (
        let at = lower.indexOf(term);
        at !== -1;
        at = lower.indexOf(term, at + term.length)
      )
        ranges.push([at, at + term.length]);
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const out = document.createDocumentFragment();
    let at = 0;
    for (const [a, b] of ranges) {
      if (a < at) continue;
      if (a > at) out.append(text.slice(at, a));
      out.append(element("mark", "", text.slice(a, b)));
      at = b;
    }
    out.append(text.slice(at));
    return out;
  }
  const shownTitleOf = (note) =>
    note.title ||
    noteTitles.get(titleKey(note.path)) ||
    note.name.replace(/\.(md|markdown)$/i, "");
  function parentFolderPath(filePath) {
    const matched = browsingRoots()
      .filter((r) => within(filePath, r.path))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (!matched) {
      const parts = String(filePath).split(/[\\/]/).filter(Boolean);
      return parts.length >= 2 ? parts[parts.length - 2] : "";
    }
    const base = matched.path.replace(/[\\/]+$/, "");
    const inside = String(filePath)
      .slice(base.length)
      .replace(/^[\\/]+/, "")
      .replace(/\\/g, "/");
    const slash = inside.lastIndexOf("/");
    const relParent = slash >= 0 ? inside.slice(0, slash) : "";
    const isOutside = !roots.some((r) => within(matched.path, r.path));
    if (isOutside || roots.length > 1)
      return relParent ? `${matched.name}/${relParent}` : matched.name;
    return relParent || matched.name;
  }
  function attachFolder(titleBtn, folder) {
    if (!folder || titleBtn.querySelector(".text-note-folder")) return;
    titleBtn.classList.add("has-folder");
    const span = element("span", "text-note-folder");
    const inner = document.createElement("span");
    inner.dir = "ltr";
    inner.textContent = folder;
    span.append(inner);
    const count = titleBtn.querySelector(".text-note-count");
    if (count) count.before(span);
    else titleBtn.append(span);
  }
  const expandedHits = new Set();
  const collapseCallbacks = new Map();
  function collapseExpandedHits() {
    if (!expandedHits.size) return false;
    const keys = [...expandedHits];
    expandedHits.clear();
    for (const key of keys) collapseCallbacks.get(key)?.();
    return true;
  }
  // One result: the note's name as the tree shows it (its title, else its
  // file name without ".md"; words marked), how many hits, and its best
  // hits. The title's own line is left out when body hits remain, and a
  // section is named once for the hits that follow in it (a heading found
  // names the section of the hits under it). open(hit) opens it there.
  function resultItem(
    { name, path, title: indexedTitle, count, hits = [] },
    terms,
    open,
    typeset,
    { folder = null } = {},
  ) {
    const shown =
      indexedTitle ||
      noteTitles.get(titleKey(path)) ||
      name.replace(/\.(md|markdown)$/i, "");
    const noteKey = titleKey(path);
    const item = element("div", "text-note");
    const title = element("button", "text-note-name");
    title.title = path;
    const label = element("span", "text-note-title");
    label.append(markWords(shown, terms));
    title.append(label);
    if (count) title.append(element("span", "text-note-count", String(count)));
    if (folder) attachFolder(title, folder);
    item.append(title);
    const plain = (hit) =>
      hit.snippet
        .map(([text]) => text)
        .join("")
        .trim();
    const dropH1 =
      hits.length > 1 && hits[0].heading && plain(hits[0]) === shown;
    const allHits = dropH1 ? hits.slice(1) : hits;
    const body = document.createElement("div");
    body.className = "text-note-hits";
    item.append(body);
    const renderBody = (localTypeset, { focusFirstNew = false } = {}) => {
      const wasInside = body.contains(document.activeElement);
      body.replaceChildren();
      const isExpanded =
        allHits.length > SHOWN_HITS && expandedHits.has(noteKey);
      const visible = isExpanded ? allHits : allHits.slice(0, SHOWN_HITS);
      let named = shown;
      let underHeading = false;
      for (const hit of visible) {
        const b = element("button", "text-hit");
        b.title = t("第 {line} 行", { line: hit.line });
        if (hit.heading) {
          named = plain(hit);
          underHeading = true;
        } else {
          const alreadyNamed =
            !hit.section ||
            hit.section === named ||
            hit.section.endsWith(` › ${named}`);
          if (!alreadyNamed) {
            b.append(element("span", "text-hit-section", `§ ${hit.section}`));
            named = hit.section;
            underHeading = false;
          }
          if (underHeading) b.classList.add("under-heading");
        }
        const line = element(
          "span",
          hit.heading ? "text-hit-line heading" : "text-hit-line",
        );
        for (const [text, mark] of hit.snippet)
          line.append(
            mark ? element("mark", "", text) : document.createTextNode(text),
          );
        // Formulas are typeset once KaTeX is loaded; until then, as written.
        if (mayContainMath(hit.snippet.map(([text]) => text).join(""))) {
          line.dataset.markdown = snippetMarkdown(hit.snippet);
          localTypeset.push(line);
        }
        b.append(line);
        b.onclick = run(() => open(hit));
        body.append(b);
      }
      if (!isExpanded && allHits.length > SHOWN_HITS) {
        const more = element(
          "button",
          "text-hit-more",
          t("+{count} 更多", { count: allHits.length - SHOWN_HITS }),
        );
        more.type = "button";
        more.onclick = () => {
          expandedHits.add(noteKey);
          const extraMath = [];
          renderBody(extraMath, { focusFirstNew: true });
          typesetLater(extraMath);
        };
        body.append(more);
      }
      if (focusFirstNew) {
        const hitButtons = body.querySelectorAll(".text-hit");
        hitButtons[SHOWN_HITS]?.focus();
      } else if (wasInside && !body.contains(document.activeElement)) {
        title.focus();
      }
    };
    collapseCallbacks.set(noteKey, () => {
      if (!item.isConnected) return;
      renderBody([]);
    });
    title.onclick = run(() => {
      if (expandedHits.delete(noteKey)) {
        renderBody([]);
        return;
      }
      return open(allHits[0] || null);
    });
    renderBody(typeset);
    return item;
  }
  function typesetLater(lines) {
    if (!lines.length) return;
    loadMath()
      .then(() => {
        for (const line of lines)
          if (line.isConnected)
            line.innerHTML = renderMarkdown(line.dataset.markdown).html;
      })
      .catch(() => {});
  }
  // Folders shown in the tree that the library does not cover (the open
  // note's folder elsewhere): searched by file name on disk, which is slower.
  const outsideLibrary = () =>
    browsingRoots().filter(
      (folder) => !roots.some((root) => within(folder.path, root.path)),
    );
  // One list, like a search engine's: every note once, its name and text
  // searched together, best first. Results stay until the next ones arrive.
  async function search(q, epoch) {
    const tree = $("#tree");
    const top = tree.scrollTop;
    // The tree's place, for coming back to it when the search is cleared.
    if (!treePlace && tree.querySelector("details.folder"))
      treePlace = { top, focus: rowKey(document.activeElement) };
    const found =
      roots.length && api.searchText
        ? await api.searchText(q)
        : { terms: [], total: 0, results: [] };
    if (epoch !== searchEpoch) return;
    const terms = found.terms.length ? found.terms : [q.toLowerCase()];
    const list = element("div", "search-results"),
      typeset = [];
    collapseCallbacks.clear();
    const titleCounts = new Map();
    const rendered = [];
    for (const note of found.results) {
      const key = shownTitleOf(note).toLowerCase();
      titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
    }
    for (const note of found.results) {
      const key = shownTitleOf(note).toLowerCase();
      const folder =
        titleCounts.get(key) > 1 ? parentFolderPath(note.path) : null;
      const item = resultItem(
        note,
        terms,
        (hit) => openResult(note.path, hit, found.terms),
        typeset,
        { folder },
      );
      rendered.push({ key, path: note.path, item });
      list.append(item);
    }
    const fragment = document.createDocumentFragment();
    if (!roots.length)
      fragment.append(info(t("用“打开文件夹”加入笔记库后，可以搜索笔记内容")));
    fragment.append(list);
    const summary = info(
      found.total > found.results.length
        ? t("共 {count} 篇笔记，仅显示前 {shown} 篇", {
            count: found.total,
            shown: found.results.length,
          })
        : found.total
          ? t("共 {count} 篇笔记", { count: found.total })
          : t("没有匹配的笔记"),
    );
    fragment.append(summary);
    // A large library is still being read: say so; results follow.
    if (found.indexing)
      fragment.append(
        info(
          t("正在读取笔记库（已读 {count} 篇），结果会继续更新", {
            count: found.indexed,
          }),
        ),
      );
    tree.replaceChildren(fragment);
    markCurrentFile();
    if (keepScroll) tree.scrollTop = top;
    typesetLater(typeset);
    // File names in folders outside the library, appended when they come.
    const outside = outsideLibrary();
    if (!outside.length) return;
    const names = await api.search(
      outside.slice(0, 10).map((r) => r.id),
      q,
    );
    if (epoch !== searchEpoch) return;
    // A large folder is walked in the background; results follow.
    if (names.scanning)
      summary.after(
        info(
          t("仍在查找 {folder} 中的文件名，结果会继续更新", {
            folder: outside.map((r) => r.name).join(", "),
          }),
        ),
      );
    const shown = new Set(found.results.map((note) => note.path.toLowerCase()));
    const extraItems = names.items.filter(
      (file) => !shown.has(file.path.toLowerCase()),
    );
    for (const file of extraItems) {
      const key = shownTitleOf(file).toLowerCase();
      titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
    }
    for (const entry of rendered) {
      if (titleCounts.get(entry.key) > 1) {
        const btn = entry.item.querySelector(".text-note-name");
        if (btn) attachFolder(btn, parentFolderPath(entry.path));
      }
    }
    let added = 0;
    for (const file of extraItems) {
      const key = shownTitleOf(file).toLowerCase();
      const folder =
        titleCounts.get(key) > 1 ? parentFolderPath(file.path) : null;
      list.append(
        resultItem(
          file,
          terms,
          async () => add(await api.openChild(file.parent, file.name)),
          [],
          { folder },
        ),
      );
      added++;
    }
    if (added)
      summary.textContent = t("共 {count} 篇笔记", {
        count: found.total + added,
      });
  }
  let keepScroll = false;
  const filterBox = $("#file-filter");
  filterBox.oninput = (e) => {
    clearTimeout(searchTimer);
    expandedHits.clear();
    const q = e.target.value.trim(),
      epoch = ++searchEpoch;
    if (!q) {
      run(showTree)();
      return;
    }
    if (!api) return;
    // The index answers from memory: results follow the typing.
    searchTimer = setTimeout(() => run(() => search(q, epoch))(), 60);
  };
  // ↓ moves into the results, ↑/↓ between them; Enter opens the first.
  const resultButtons = () => [
    ...$("#tree").querySelectorAll(".search-results button"),
  ];
  filterBox.addEventListener("keydown", (event) => {
    if (!filterBox.value.trim()) return;
    if (event.key === "Escape" && collapseExpandedHits()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      resultButtons()[0]?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      resultButtons()[0]?.click();
    }
  });
  $("#tree").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && collapseExpandedHits()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = resultButtons(),
      at = buttons.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && at === 0) filterBox.focus();
    else
      buttons[
        Math.min(buttons.length - 1, at + (event.key === "ArrowDown" ? 1 : -1))
      ].focus();
  });
  // The tree by keyboard: ↑/↓ from row to row (Home/End to the ends), →
  // opens a closed row or goes to the first entry inside, ← closes an open
  // row or goes to the row it is under. Enter is the row's own: it opens a
  // note and folds a folder.
  const treeRows = () =>
    [
      ...$("#tree").querySelectorAll(
        "button.file, details.folder > summary, .tree-unlisted",
      ),
    ].filter((el) => el.getClientRects().length);
  // What a row opens and closes: a folder, a note's sub-pages, the entries
  // its index does not list. Null for a note without sub-pages.
  function foldOf(row) {
    if (row.matches("summary")) {
      const details = row.parentElement;
      const open = details.open && !details.hasAttribute("data-fold-closing");
      return {
        own: details,
        inside: details,
        open,
        set: (next) =>
          details._toggleFolder
            ? details._toggleFolder(next, { animate: true })
            : (details.open = next),
      };
    }
    if (row.matches(".tree-unlisted")) {
      const open = row.getAttribute("aria-expanded") === "true";
      return {
        own: row,
        inside: row.nextElementSibling,
        open,
        set: (to) => to !== open && row.click(),
      };
    }
    const page = row.parentElement.matches(".page-row")
      ? row.parentElement.parentElement
      : null;
    if (!page) return null;
    const closed = page.classList.contains("closed");
    return {
      own: page,
      inside: page,
      open: !closed,
      set: (open) =>
        open === closed &&
        page.querySelector(":scope > .page-row > .page-twisty").click(),
    };
  }
  function parentRowOf(row) {
    const box = (foldOf(row)?.own || row).parentElement;
    if (box.matches("details.folder"))
      return box.classList.contains("focus-root")
        ? $("#tree-focus")
        : box.firstElementChild;
    if (box.matches(".pages"))
      return box.previousElementSibling.querySelector(":scope > .file");
    if (box.matches(".tree-unlisted-entries"))
      return box.previousElementSibling;
    return null;
  }
  const KEYS = [
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
  ];
  $("#tree").addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (!KEYS.includes(event.key)) return;
    const rows = treeRows();
    const at = rows.indexOf(event.target);
    if (at < 0) return;
    event.preventDefault();
    const go = (el) => {
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest" });
    };
    const row = rows[at];
    if (event.key === "ArrowUp")
      return go(rows[at - 1] || (focusedFolder ? $("#tree-focus") : null));
    if (event.key === "ArrowDown") return go(rows[at + 1]);
    if (event.key === "Home") return go(rows[0]);
    if (event.key === "End") return go(rows.at(-1));
    const fold = foldOf(row);
    if (event.key === "ArrowRight") {
      if (!fold) return;
      if (!fold.open) return fold.set(true);
      const next = rows[at + 1];
      if (next && fold.inside.contains(next) && next !== row) go(next);
      return;
    }
    if (fold?.open) return fold.set(false);
    go(parentRowOf(row));
  });
  // Ctrl+Shift+. focuses the folder in focus; Esc or Alt+← in the tree
  // (or on the row above it) goes back to the whole library.
  $("#library-panel").addEventListener("keydown", (event) => {
    const summary = event.target.closest?.("#tree details.folder > summary");
    if (
      summary &&
      event.ctrlKey &&
      event.shiftKey &&
      (event.code === "Period" || event.key === ">")
    ) {
      event.preventDefault();
      run(() => focusFolder(summary.parentElement))();
      return;
    }
    if (!focusedFolder || !event.target.closest?.("#tree, #tree-focus")) return;
    if (event.target.closest("input, textarea")) return;
    const back =
      (event.key === "Escape" && !event.altKey) ||
      (event.key === "ArrowLeft" &&
        event.altKey &&
        !event.shiftKey &&
        !event.ctrlKey);
    if (!back) return;
    event.preventDefault();
    event.stopPropagation();
    run(unfocusFolder)();
  });
  // ↓ from the empty search box goes into the tree.
  filterBox.addEventListener("keydown", (event) => {
    if (filterBox.value.trim() || event.key !== "ArrowDown") return;
    const first = treeRows()[0];
    if (!first) return;
    event.preventDefault();
    first.focus();
  });
  // Ctrl+Shift+F: the search box, with a short selection as the query.
  function focusSearch(text = "") {
    filterBox.focus();
    if (text && text !== filterBox.value) {
      filterBox.value = text;
      filterBox.oninput({ target: filterBox });
    }
    filterBox.select();
  }
  // Notes changed on disk: search again, keeping the list where it was.
  function researchText() {
    const filter = $("#file-filter"),
      q = filter.value.trim();
    if (!q || !api) return;
    keepScroll = true;
    run(() => search(q, ++searchEpoch).finally(() => (keepScroll = false)))();
  }
  // A change on disk (another program added, renamed or removed notes): rebuild
  // with the same folders open and the same scroll position; a filter in use
  // is searched again instead.
  async function refresh() {
    const filter = $("#file-filter"),
      tree = $("#tree");
    if (filter.value.trim()) return filter.oninput({ target: filter });
    if (treePlace) return showTree();
    const top = tree.scrollTop;
    await renderTree();
    tree.scrollTop = top;
    markCurrentFile();
  }
  // ── The tree's own file operations (right-click, F2, Delete) ──
  // A name typed in place: in a new row at the top of a folder, or over the
  // entry being renamed. Enter or leaving the box takes it, Esc cancels.
  function askName({ place, value = "", label, selectTo = value.length }) {
    return new Promise((resolve) => {
      const input = element("input", "tree-name");
      input.value = value;
      input.setAttribute("aria-label", label);
      input.spellcheck = false;
      const restore = place(input);
      let done = false;
      const finish = (name) => {
        if (done) return;
        done = true;
        restore();
        resolve(name);
      };
      input.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          finish(input.value.trim() || null);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        }
      });
      // Inside a folder's name: clicks stay in the box.
      input.addEventListener("click", (event) => event.preventDefault());
      input.addEventListener("blur", () => finish(input.value.trim() || null));
      input.focus();
      input.setSelectionRange(0, selectTo);
    });
  }
  const folderOf = (el) => el.closest("details.folder");
  const parentFolderOf = (details) =>
    details.parentElement.closest("details.folder");
  const baseLength = (name) => {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? dot : name.length;
  };
  // kind: "note" | "folder"; under: a note of the folder whose child page
  // the new note becomes (the folder's index lists it under that note).
  async function create(details, kind, under = null) {
    await details.load();
    const folder = folderInfo(details);
    if (under) {
      const index = await ensureIndex(folder);
      if (!index) return;
      if (
        indexBusy(index, (name) =>
          t("{name} 有未保存的修改，请先保存，再调整目录", { name }),
        )
      )
        return;
    }
    // The parent's row, found again after an index was started.
    const parentRow = () => {
      const row = [...$("#tree").querySelectorAll("button.file")].find(
        (el) => el.dataset.path === under.path,
      );
      return row?.closest(".page") || row;
    };
    const name = await askName({
      label: under
        ? t("新子页名称")
        : kind === "folder"
          ? t("新文件夹名称")
          : t("新笔记名称"),
      place: (input) => {
        const row = element("div", "tree-new");
        row.dataset.kind = under ? "child" : kind;
        row.append(input);
        const parent = under && parentRow();
        if (parent) parent.after(row);
        else
          [...$("#tree").querySelectorAll("details.folder")]
            .find((el) => el.dataset.id === folder.id)
            ?.querySelector(":scope > summary")
            .after(row);
        return () => row.remove();
      },
    });
    if (!name) return;
    // One name per note: the name typed is its heading, and its file name
    // is made from it ("v1.2" is a name, not an extension).
    const ext = (NOTE_EXTENSION.exec(name) || [".md"])[0];
    const title = kind === "folder" ? name : baseName(name);
    const full = kind === "folder" ? safeBase(name) : safeFileName(title, ext);
    if (!full) return report(t("名称不能为空"));
    const start = kind === "folder" ? "" : newNoteText(full);
    const made = await api.createEntry(
      folder.id,
      full,
      kind,
      kind === "folder"
        ? ""
        : (setNoteName(start, { heading: title, insert: true, title }) ??
            start),
      { under: under?.name ?? null, drafts: drafts() },
    );
    if (made.index?.draft) patchDrafts({ moves: [], drafts: [made.index] });
    await refresh();
    if (kind === "folder") await revealFolder(made.path);
    else openNew(made);
    if (made.index?.error) report(made.index.error);
  }
  // The rename or move last made, for its undo (the menu offers it).
  let lastMove = null;
  const refreshLastMove = () =>
    api?.lastMove?.().then(
      (value) => (lastMove = value),
      () => {},
    );
  refreshLastMove();
  // The notes whose links a rename or move changes: on disk (from main),
  // with the open drafts' own counts in their place.
  function withDrafts(affected, moves, anchors = []) {
    // The folder's own index changes anyway (not asked about), as in main.
    const dir = (p) => p.replace(/[\\/][^\\/]*$/, "").toLowerCase();
    const own = draftLinks(moves, anchors).filter(
      (note) =>
        !(
          isIndexName(note.name) &&
          moves.some(([from]) => dir(from) === dir(note.path))
        ),
    );
    const keys = new Set(own.map((note) => note.path.toLowerCase()));
    return [
      ...affected.filter((note) => !keys.has(note.path.toLowerCase())),
      ...own,
    ].sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  }
  // After a rename, move or undo: drafts patched, tabs and folds follow.
  function followMoves(result, links) {
    const patched = patchDrafts({
      moves: result.moves || [],
      links,
      drafts: result.drafts || [],
      anchors: result.anchors || [],
      // Notes rewritten in place (no file moved): open ones read again.
      reread: Boolean(
        result.rewritten || result.updated || result.restored?.length,
      ),
    });
    renamed(result.files || []);
    const moves = result.moves || [];
    for (const page of [...closedPages]) {
      const next = movedPathOf(page, moves);
      if (next !== page) {
        closedPages.delete(page);
        closedPages.add(next);
      }
    }
    // Folders open in the tree stay open where they went.
    for (const set of [expanded, foldedRoots])
      for (const key of [...set]) {
        const next = pathKey(movedPathOf(key, moves));
        if (next !== key) {
          set.delete(key);
          set.add(next);
        }
      }
    // Folders kept in the settings by path (left out of search, open to
    // AI) and library folders inside what moved follow it.
    if (moves.length) {
      const settings = getSettings();
      const patch = {};
      for (const key of ["searchExclude", "aiLibraries"]) {
        const list = settings[key];
        if (!Array.isArray(list)) continue;
        const next = list.map((p) => movedPathOf(p, moves));
        if (next.some((p, i) => p !== list[i])) patch[key] = next;
      }
      if (Object.keys(patch).length) changeSettings(patch);
      let rooted = false;
      for (const root of roots) {
        const next = movedPathOf(root.path, moves);
        if (next === root.path) continue;
        root.path = next;
        root.name = next.split(/[\\/]/).filter(Boolean).pop() || next;
        rooted = true;
      }
      if (rooted) changed();
    }
    return patched || 0;
  }
  // The toast after a rename or move, with its undo.
  function reportMove(message, result) {
    const failed = (result.failed || []).map((f) =>
      f.path ? f.path.split(/[\\/]/).pop() : f.error,
    );
    if (failed.length)
      message +=
        t("；") +
        t("{count} 个文件未能更新：{names}", {
          count: failed.length,
          names: failed.join(", "),
        });
    report(message, [t("撤销"), run(undoMove)]);
  }
  async function rename(target) {
    const isFolder = target.matches("summary");
    const details = folderOf(target);
    const folder = isFolder ? parentFolderOf(details) : details;
    const old = isFolder ? details.dataset.name : target.dataset.name;
    // A note with a heading is renamed by its heading (as written); one
    // without, by its file name.
    const heading = isFolder ? null : target.dataset.heading || null;
    const value = heading ?? old;
    const typed = await askName({
      value,
      selectTo: isFolder || heading ? value.length : baseLength(old),
      label: t("新名称"),
      place: (input) => {
        if (isFolder) {
          const kept = [...target.childNodes];
          target.replaceChildren(input);
          return () => target.replaceChildren(...kept);
        }
        target.hidden = true;
        target.after(input);
        return () => {
          input.remove();
          target.hidden = false;
        };
      },
    });
    if (!typed || typed === value) return;
    // A file name typed with an extension the library opens takes it.
    const typedExt =
      isFolder || heading
        ? null
        : (/\.(md|markdown|mdown|mkd|txt|diff|patch)$/i.exec(typed) || [
            null,
          ])[0];
    const title = typedExt ? typed.slice(0, -typedExt.length) : typed;
    // Its own extension again is no change of extension.
    const sameExt =
      typedExt && old.toLowerCase().endsWith(typedExt.toLowerCase());
    await renameTo({
      folderId: folder.dataset.id,
      name: old,
      title,
      shown: isFolder ? old : target.dataset.title || old,
      directory: isFolder,
      ext: sameExt ? null : typedExt,
    });
  }
  // Rename a note or folder by its new name (title: a note's heading as
  // typed, or a folder's name): the file name is made from it, and the
  // folder's index, the note's heading and the links to it follow. The
  // reader is asked first when links in other notes would change.
  // Returns whether it was renamed.
  async function renameTo({
    folderId,
    name,
    title,
    shown = name,
    directory = false,
    // An extension typed with the name (".txt"): the file takes it.
    ext: typedExt = null,
    focus = true,
  }) {
    if (!api?.renameEntry) return null;
    // The name on disk as it will most likely be (main makes the real one
    // from the title, numbering it when it is taken).
    const ext = directory
      ? ""
      : typedExt || (/\.[^.]+$/.exec(name) || [".md"])[0];
    const guess =
      safeFileName(directory ? title : plainTitle(title), ext) || name;
    const plan = api.planRename
      ? await api.planRename(folderId, name, guess, {
          title,
          ...(typedExt ? { ext: typedExt } : {}),
        })
      : { moves: [], affected: [], newName: guess };
    const affected = withDrafts(plan.affected, plan.moves, plan.anchors);
    const newName = plan.newName || guess;
    // Said as it is shown: a note by its heading, else by its file name.
    const to = shown === name ? newName : plainTitle(title) || newName;
    let links = true;
    if (affected.length) {
      const choice = await askLinks({
        kind: "rename",
        title: t("把“{name}”改名为“{to}”", { name: shown, to }),
        affected,
        indexing: plan.indexing,
      });
      if (!choice) return false;
      links = choice.links;
    }
    const result = await api.renameEntry(folderId, name, newName, {
      links,
      drafts: drafts(),
      title,
      ...(typedExt ? { ext: typedExt } : {}),
    });
    const patched = followMoves(result, links);
    await refresh();
    await refreshLastMove();
    if (focus && result.path) await focusRow(result.path);
    const count = (result.rewritten || 0) + patched;
    if (!result.moves?.length && !count && !result.updated) return result;
    if (links && count)
      reportMove(t("已改名，{count} 篇笔记中的链接已更新", { count }), result);
    else if (!links && affected.length)
      reportMove(
        t("已重命名。{count} 篇笔记中的链接仍指向旧名称", {
          count: affected.length,
        }),
        result,
      );
    else reportMove(t("已改名为“{name}”", { name: to }), result);
    return result;
  }
  // A note saved with a new leading heading (before: its text as it was
  // on disk): renamed after it, its index entry and the links to it
  // following, with nothing asked; one toast with its undo. Saves come one
  // after another, each renaming at most once.
  let naming = Promise.resolve();
  function nameSaved(doc, before, text = doc.text) {
    naming = naming
      .then(() => syncName(doc, before, text))
      .catch((error) => report(error.message));
    return naming;
  }
  async function syncName(doc, before, text) {
    if (!api?.renameEntry || !doc?.fileId || !doc.path) return;
    if (isIndexName(doc.name || "")) return;
    // What was saved (the reader may have typed on since).
    const now = leadingHeading(text);
    const was = leadingHeading(before ?? "");
    if (!now || now.raw === was?.raw) return;
    const folder = await api.currentFolder(doc.fileId);
    const result = await api.renameEntry(folder.id, doc.name, null, {
      links: true,
      drafts: drafts(),
      title: now.raw,
      // The heading before the save ("" when it had none): main then knows
      // the note holds the new one already.
      previous: was?.raw ?? "",
    });
    const patched = followMoves(result, true);
    await refresh();
    await refreshLastMove();
    const count = (result.rewritten || 0) + patched + (result.updated || 0);
    if (!result.moves?.length && !count) return;
    reportMove(t("已更新 {count} 篇笔记", { count }), result);
  }
  // A note or folder (moved: { folder: id, folderPath, name, path,
  // directory }) moved to another folder (dest: its path; asked for when
  // not given), with its child pages if the reader keeps them along.
  async function moveEntry(moved, dest = null) {
    if (!api.planMove) return;
    if (!dest) {
      const folders = await api.libraryFolders();
      dest = await pickFolder({
        title: t("把“{name}”移动到…", { name: moved.name }),
        folders,
        exclude: (p) =>
          samePath(p, moved.folderPath) ||
          (moved.directory && within(p, moved.path)),
      });
      if (!dest) return;
    }
    const plan = await api.planMove(moved.folder, moved.name, dest);
    const to = plan.to.split(/[\\/]/).filter(Boolean).pop() || plan.to;
    const affected = withDrafts(plan.affected, plan.moves);
    const along = plan.children.length
      ? {
          children: plan.children,
          affected: withDrafts(plan.affectedWith, plan.movesWith),
        }
      : null;
    let choice = { links: true, children: false };
    if (affected.length || along || plan.childrenError) {
      choice = await askLinks({
        kind: "move",
        title: t("把“{name}”移到“{to}”", { name: moved.name, to }),
        affected,
        with: along,
        indexing: plan.indexing,
        childrenError: plan.childrenError,
      });
      if (!choice) return;
    }
    const result = await api.moveEntry(moved.folder, moved.name, dest, {
      ...choice,
      drafts: drafts(),
    });
    const patched = followMoves(result, choice.links);
    await refresh();
    await refreshLastMove();
    const count = (result.rewritten || 0) + patched;
    reportMove(
      choice.links && count
        ? t("已移到“{folder}”，{count} 篇笔记中的链接已更新", {
            folder: to,
            count,
          })
        : t("已移到“{folder}”", { folder: to }),
      result,
    );
  }
  // The row's entry as moveEntry takes it.
  function movingOf(target) {
    const isFolder = target.matches("summary");
    const details = folderOf(target);
    const folder = isFolder ? parentFolderOf(details) : details;
    return {
      folder: folder.dataset.id,
      folderPath: folder.dataset.path,
      name: isFolder ? details.dataset.name : target.dataset.name,
      path: isFolder ? details.dataset.path : target.dataset.path,
      directory: isFolder,
    };
  }
  // The last rename or move taken back: names, index entries and links.
  async function undoMove() {
    const result = await api.undoMove(drafts());
    lastMove = null;
    // Links are written back only where the move rewrote them.
    followMoves(result, result.links !== false);
    await refresh();
    await refreshLastMove();
    const skipped = (result.skipped || []).map((p) => p.split(/[\\/]/).pop());
    report(
      skipped.length
        ? t(
            "已撤销上次改名/移动；{count} 个文件之后又有修改，未还原：{names}",
            {
              count: skipped.length,
              names: skipped.join(", "),
            },
          )
        : t("已撤销上次改名/移动"),
    );
    return result;
  }
  // "Unify names…" on a folder: each note's file name, index entry, heading
  // and front-matter title made one name, after the reader saw the list.
  const unifyItem = (details) => [
    t("统一名字…"),
    run(() => unify(details)),
    !api?.planUnify,
    t("文件名、目录条目和标题统一为笔记的标题"),
  ];
  // `note`: one note of the folder (its file name, and the name shown), as
  // a note's menu and the index view's mark offer it.
  async function unify(details, note = null) {
    const id = details.dataset.id;
    const only = note?.name;
    const choice = await askUnify({
      folder: details.dataset.name,
      note: note?.title ?? null,
      plan: (deep) => api.planUnify(id, { deep, only, drafts: drafts() }),
    });
    if (!choice) return;
    const result = await api.unifyNames(id, {
      deep: choice.deep,
      only,
      expect: choice.expect,
      drafts: drafts(),
    });
    const patched = followMoves(result, true);
    await refresh();
    await refreshLastMove();
    const count = (result.rewritten || 0) + patched + (result.updated || 0);
    reportMove(
      t("已统一 {notes} 篇笔记的名字，更新了 {count} 个文件", {
        notes: result.changed || 0,
        count,
      }),
      result,
    );
  }
  // One note's names unified ({ folderId, name: its file name, title: the
  // name it shows }), after the reader saw what changes.
  const unifyNote = ({ folderId, name, title }) =>
    unify({ dataset: { id: folderId, name: "" } }, { name, title });
  // What the menu says undo would take back.
  function lastMoveItem() {
    const label = lastMove?.label;
    const detail = !label
      ? undefined
      : label.kind === "rename"
        ? t("“{name}”改名为“{to}”", { name: label.name, to: label.to })
        : label.kind === "repair"
          ? t("修复了“{name}”中指向“{to}”的链接", label)
          : label.kind === "unify"
            ? t("统一了“{name}”中的名字", { name: label.name })
            : t("“{name}”移到“{to}”", { name: label.name, to: label.to });
    return [t("撤销上次改名/移动"), run(undoMove), !lastMove, detail];
  }
  // ── Repair after changes made elsewhere (desktop/note-repair.mjs) ──
  // One link of a note (its path; href as written) whose target is gone:
  // the reader chooses, nothing is guessed. index: an index entry.
  async function repairLink(note, href, { index = false } = {}) {
    const options = await api.repairOptions(note, href);
    if (!options.missing) {
      report(t("链接的目标存在，不需要修复"));
      return;
    }
    const action = await askRepair({
      name: options.name,
      rel: href.replace(/[#?].*$/, ""),
      candidates: options.candidates,
      creatable: options.creatable,
      index,
    });
    if (!action) return;
    const result = await api.repairLink(note, href, action, drafts());
    if (result.draft) repaired(result.draft);
    else patchDrafts({ moves: [], drafts: [], reread: true });
    await refresh();
    await refreshLastMove();
    if (result.unchanged) return;
    const message =
      action.kind === "create"
        ? t("已新建“{name}”", { name: options.name })
        : action.kind === "remove"
          ? t("已移除指向“{name}”的链接", { name: options.name })
          : t("链接已改为指向“{name}”", {
              name: action.to.split(/[\\/]/).pop(),
            });
    // A draft patched in memory is undone in its editor.
    report(message, result.draft ? null : [t("撤销"), run(undoMove)]);
  }
  // The index's entries whose note is gone: one is chosen (when there are
  // several), then repaired like a link.
  async function repairIndex(details) {
    const issues = await api.indexIssues(details.dataset.id);
    if (!issues.missing?.length) {
      report(t("目录中的条目都存在"));
      return;
    }
    let entry = issues.missing[0];
    if (issues.missing.length > 1) {
      const chosen = await pickFolder({
        title: t("修复目录中不存在的条目"),
        folders: issues.missing.map((m) => ({
          path: String(m.line),
          name: m.title || m.name,
          rel: m.name,
        })),
        filterLabel: t("筛选条目"),
        emptyText: t("没有匹配的条目"),
        actionLabel: t("修复这一项"),
      });
      if (chosen === null) return;
      entry = issues.missing.find((m) => String(m.line) === chosen);
    }
    await repairLink(issues.index, entry.href, { index: true });
  }
  async function trash(target) {
    const isFolder = target.matches("summary");
    const details = folderOf(target);
    const folder = isFolder ? parentFolderOf(details) : details;
    const name = isFolder ? details.dataset.name : target.dataset.name;
    const at = isFolder ? details.dataset.path : target.dataset.path;
    const unsaved = unsavedUnder(at);
    if (unsaved.length) {
      report(t("{name} 有未保存的修改，请先保存或关闭", { name: unsaved[0] }));
      return;
    }
    const question = isFolder
      ? t("把文件夹“{name}”及其中的全部内容移到回收站？", { name })
      : t("把“{name}”移到回收站？", { name });
    if (!window.confirm(question)) return;
    const result = await api.trashEntry(folder.dataset.id, name, drafts());
    if (result.index?.draft) patchDrafts({ moves: [], drafts: [result.index] });
    trashed(result.path);
    await refresh();
  }
  async function moveRoot(details, step) {
    const at = roots.findIndex((root) => root.id === details.dataset.id);
    const to = at + step;
    if (at < 0 || to < 0 || to >= roots.length) return;
    [roots[at], roots[to]] = [roots[to], roots[at]];
    await refresh();
    changed();
  }
  async function removeRoot(details) {
    const at = roots.findIndex((root) => root.id === details.dataset.id);
    if (at < 0) return;
    roots.splice(at, 1);
    await refresh();
    changed();
  }
  function exclusionItem(path) {
    const list = getSettings().searchExclude || [];
    const own = list.some((p) => samePath(p, path));
    if (own)
      return [
        t("恢复参与搜索和反向链接"),
        () =>
          changeSettings({
            searchExclude: list.filter((p) => !samePath(p, path)),
          }),
      ];
    if (excludedBy(list)(path))
      return [t("上级文件夹已不参与搜索"), () => {}, true];
    return [
      t("不参与搜索和反向链接"),
      () => changeSettings({ searchExclude: [...list, path] }),
    ];
  }
  // The right-click menu for an entry of the tree, or null.
  function menuFor(el) {
    const file = el.closest("#tree button.file");
    if (file) {
      const folder = folderOf(file);
      // The index file itself has no child pages and does not move.
      const own = folder && file.dataset.indexName;
      return [
        [t("打开"), () => file.click()],
        [t("复制链接"), () => copyLink(file.dataset.path)],
        null,
        [
          t("新建子页"),
          run(() =>
            create(folder, "note", {
              name: file.dataset.indexName,
              path: file.dataset.path,
            }),
          ),
          !own,
        ],
        [t("重命名…"), run(() => rename(file)), !folder],
        // A note whose file is named otherwise than its name.
        ...(folder && file.dataset.mismatch !== undefined
          ? [
              [
                t("统一名字…"),
                run(() =>
                  unify(folder, {
                    name: file.dataset.name,
                    title: file.dataset.title,
                  }),
                ),
                !api?.planUnify,
              ],
            ]
          : []),
        [t("移动到…"), run(() => moveEntry(movingOf(file))), !own],
        // The folder's index: its entries whose note is gone.
        ...(folder && file.dataset.indexFile !== undefined
          ? [
              [
                t("修复不存在的条目…"),
                run(() => repairIndex(folder)),
                !file.dataset.missing,
              ],
            ]
          : []),
        [
          t("在资源管理器中显示"),
          run(() => api.revealEntry(folder.dataset.id, file.dataset.name)),
          !folder,
        ],
        null,
        lastMoveItem(),
        null,
        [t("移到回收站"), run(() => trash(file)), !folder],
      ];
    }
    const summary = el.closest("#tree details.folder > summary");
    if (!summary) return null;
    const details = summary.parentElement;
    const own = [
      [t("新建笔记"), run(() => create(details, "note"))],
      [t("新建文件夹"), run(() => create(details, "folder"))],
      null,
    ];
    const reveal = [
      t("在资源管理器中显示"),
      run(() => api.revealEntry(details.dataset.id)),
    ];
    const focus = [t("聚焦此文件夹"), run(() => focusFolder(details))];
    if (details.classList.contains("outside"))
      return [
        ...own,
        focus,
        reveal,
        [t("加入笔记库"), run(() => addRoot(outsideFolder()))],
      ];
    if (details.classList.contains("root")) {
      const at = roots.findIndex((root) => root.id === details.dataset.id);
      return [
        ...own,
        focus,
        reveal,
        null,
        [t("上移"), run(() => moveRoot(details, -1)), at <= 0],
        [t("下移"), run(() => moveRoot(details, 1)), at >= roots.length - 1],
        [
          t("移出笔记库"),
          run(() => removeRoot(details)),
          false,
          t("只是不再列出，文件不会删除"),
        ],
        null,
        unifyItem(details),
        lastMoveItem(),
      ];
    }
    return [
      ...own,
      focus,
      [t("重命名…"), run(() => rename(summary))],
      [t("移动到…"), run(() => moveEntry(movingOf(summary)))],
      reveal,
      exclusionItem(details.dataset.path),
      null,
      unifyItem(details),
      lastMoveItem(),
      null,
      [t("移到回收站"), run(() => trash(summary))],
    ];
  }
  // F2 renames the entry in focus, Delete moves it to the Recycle Bin.
  $("#tree").addEventListener("keydown", (event) => {
    if (event.key !== "F2" && event.key !== "Delete") return;
    const target = event.target.closest?.(
      "#tree button.file, #tree details.folder > summary",
    );
    if (!target) return;
    // A library folder itself is neither renamed nor deleted here.
    if (
      target.matches("summary")
        ? folderOf(target).classList.contains("root")
        : !folderOf(target)
    )
      return;
    event.preventDefault();
    run(() => (event.key === "F2" ? rename(target) : trash(target)))();
  });
  // Read the folders again; what the reader opened stays open.
  $("#tree-refresh").onclick = run(async () => {
    $("#file-filter").value = "";
    searchEpoch++;
    clearTimeout(searchTimer);
    await refresh();
  });
  return {
    openFolder,
    renderTree,
    followCurrentFolder,
    refresh,
    focusSearch,
    researchText,
    showExcluded,
    menuFor,
    repairLink,
    revealPath,
    renameTo,
    undoMove,
    canUndoMove: () => Boolean(lastMove),
    lastMoveInfo: () => lastMove,
    unifyNote,
    nameSaved,
    // Alt+← in the tree leaves a focused folder, not the reading history.
    leavesFocus: (event) =>
      Boolean(focusedFolder && event.target.closest?.("#tree, #tree-focus")),
  };
}
