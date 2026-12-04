// The start page's table of contents: the open library's folders, one row
// each, wrapping what each folder's index (_目录.md, SUMMARY.md) lists, the
// way the index view shows a folder (src/folder-index-view.js) and the
// phone's home shows its folder (mobile/ui/index-view.js): read-only, the
// same parser (src/index-list.js), the same look (folder-index-view.css),
// the same folding (a library and its first level open, deeper levels
// closed, folds remembered). A folder without an index lists its notes and
// subfolders; pages its index leaves out come under "not in the index".
// Folders are read when first opened (api.folderIndexText), never all at
// once, so a large library costs nothing until it is browsed.
import { t } from "../desktop/i18n.mjs";
import { scanIndex, titleFor } from "./index-list.js";
import "./folder-index-view.css";

const NOTE_NAME = /\.(md|markdown|mdown|mkd|txt)$/i;
const FOLDS_KEY = "marklore.startFolds";
const lower = (s) => String(s).toLowerCase();
const collator = new Intl.Collator("zh-Hans-CN", {
  numeric: true,
  sensitivity: "base",
});

function loadFolds() {
  try {
    return JSON.parse(localStorage.getItem(FOLDS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}
function saveFolds(folds) {
  try {
    localStorage.setItem(FOLDS_KEY, JSON.stringify(folds));
  } catch {
    /* Folds are a convenience: kept when the page can keep them. */
  }
}

// A link of an index that goes deeper than a direct child ("a/b.md"):
// its path under the folder, or null for a site, an anchor or a way out.
function deeperPath(folderPath, href) {
  let target = String(href).trim();
  const angle = /^<([^>]*)>/.exec(target);
  target = angle ? angle[1] : target.split(/\s+/)[0];
  target = target.replace(/[#?].*$/, "");
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || /^[\\/]/.test(target))
    return null;
  try {
    target = decodeURIComponent(target);
  } catch {
    /* Kept as written. */
  }
  const parts = target.split(/[\\/]/).filter((p) => p && p !== ".");
  if (!parts.length || parts.includes("..") || !NOTE_NAME.test(parts.at(-1)))
    return null;
  const sep = folderPath.includes("\\") ? "\\" : "/";
  return folderPath.replace(/[\\/]+$/, "") + sep + parts.join(sep);
}

// The rows of one folder, from api.folderIndexText's answer:
// [{ kind: "note" | "folder" | "deep" | "missing" | "group", ... }].
function folderRows(data) {
  const folderId = data.folder.id;
  const items = (data.items || []).filter(
    (item) => !item.index && (item.directory || NOTE_NAME.test(item.name)),
  );
  const byName = new Map(items.map((item) => [lower(item.name), item]));
  const listed = new Set();
  const asNode = (item, title = "") =>
    item.directory
      ? {
          kind: "folder",
          folder: {
            id: item.id,
            name: item.name,
            path: item.path,
            title: item.title || item.name,
          },
          title: title || item.title || item.name,
          children: [],
        }
      : {
          kind: "note",
          folderId,
          name: item.name,
          title: title || item.title || titleFor(item.name),
          children: [],
        };
  const rows = [];
  if (data.text) {
    const scan = scanIndex(data.text);
    const build = (i) => {
      const entry = scan.entries[i];
      const children = entry.children.map(build);
      const item = entry.name && byName.get(lower(entry.name));
      if (item) {
        listed.add(item);
        const node = asNode(item, entry.title);
        // An index may nest pages under a page or a folder.
        node.children = children;
        return node;
      }
      const deep = deeperPath(data.folder.path, entry.href);
      return deep
        ? { kind: "deep", path: deep, title: entry.title, children }
        : { kind: "missing", title: entry.title, children };
    };
    for (const run of scan.runs) for (const i of run.roots) rows.push(build(i));
  }
  const rest = items
    .filter((item) => !listed.has(item))
    .sort(
      (a, b) =>
        Number(b.directory) - Number(a.directory) ||
        collator.compare(a.name, b.name),
    )
    .map((item) => asNode(item));
  if (!data.text) return rows.concat(rest);
  if (rest.length)
    rows.push({
      kind: "group",
      key: "unlisted",
      title: t("未列入目录"),
      children: rest,
    });
  return rows;
}

// Renders the contents of `roots` into `host` (emptied first). `open` has
// { note(folderId, name), path(path), folder(folder) }; `report` shows an
// error. Returns nothing; a later call replaces what an earlier one drew.
export function createStartContents({ api, host, open, report }) {
  let epoch = 0;
  const folds = loadFolds();

  async function read(folder) {
    const data = await api.folderIndexText(folder.id);
    return { title: data.folder.title || folder.name, rows: folderRows(data) };
  }

  function render(roots) {
    const mine = ++epoch;
    host.replaceChildren();
    if (!roots.length || !api?.folderIndexText) return;
    const list = document.createElement("div");
    list.className = "ix-list start-ix";
    list.setAttribute("role", "tree");
    for (const root of roots)
      list.append(
        item(
          {
            kind: "folder",
            folder: root,
            title: root.name,
            root: true,
            children: [],
          },
          1,
          mine,
        ),
      );
    host.append(list);
  }

  function item(node, level, mine) {
    const el = document.createElement("div");
    el.className = "ix-item";
    el.setAttribute("role", "treeitem");
    el.setAttribute("aria-level", String(level));
    if (node.kind === "folder" || node.kind === "group")
      el.dataset.kind = node.kind;
    if (node.kind === "missing") el.classList.add("missing");
    const row = document.createElement("div");
    row.className = "ix-row";
    const lazy = node.kind === "folder";
    const key = lazy
      ? `folder:${lower(node.folder.path)}`
      : `${node.kind}:${node.folderId || ""}:${node.name || node.path || node.key || node.title}`;
    const expandable = lazy || node.children.length > 0;
    let closed = expandable && (folds[key] ?? level >= 2);
    let childBox = null,
      filled = false;

    const twisty = document.createElement("button");
    twisty.type = "button";
    twisty.className = "ix-twisty";
    twisty.textContent = " ";
    const label = t("展开或折叠 {name} 的子页", { name: node.title });
    twisty.setAttribute("aria-label", label);
    const setClosed = (next) => {
      closed = next;
      folds[key] = next;
      saveFolds(folds);
      el.classList.toggle("closed", next);
      el.setAttribute("aria-expanded", String(!next));
      if (!next) fill();
    };
    twisty.addEventListener("click", () => setClosed(!closed));

    const fillWith = (children) => {
      if (mine !== epoch) return;
      if (!children.length) {
        // An empty folder: nothing to fold.
        twisty.replaceWith(space());
        el.removeAttribute("aria-expanded");
        el.classList.remove("closed");
        childBox.remove();
        return;
      }
      const rail = document.createElement("button");
      rail.type = "button";
      rail.className = "ix-rail";
      rail.setAttribute("aria-label", label);
      rail.addEventListener("click", () => setClosed(true));
      childBox.append(rail);
      for (const child of children)
        childBox.append(item(child, level + 1, mine));
    };
    const fill = () => {
      if (filled) return;
      filled = true;
      if (!lazy) return fillWith(node.children);
      read(node.folder).then(
        ({ title, rows }) => {
          if (mine !== epoch) return;
          if (node.root && title) titleEl.textContent = title;
          // What the parent index nests under the folder, then the
          // folder's own entries that are not among those.
          const shown = new Set(
            node.children
              .filter((c) => c.kind === "note")
              .map((c) => lower(c.name)),
          );
          fillWith(
            node.children.concat(
              rows.filter(
                (r) => !(r.kind === "note" && shown.has(lower(r.name))),
              ),
            ),
          );
        },
        (error) => {
          if (mine !== epoch) return;
          filled = false;
          report?.(error?.message || String(error));
        },
      );
    };

    row.append(expandable ? twisty : space());
    const clickable = node.kind !== "missing" && node.kind !== "group";
    const titleEl = document.createElement(clickable ? "a" : "span");
    titleEl.className = "ix-title";
    titleEl.textContent = node.title;
    if (clickable) {
      titleEl.href = "#";
      titleEl.title =
        node.kind === "folder" ? node.folder.path : node.path || node.name;
      const trigger = (background) => {
        if (node.kind === "note")
          open.note(node.folderId, node.name, { background });
        else if (node.kind === "deep") open.path(node.path, { background });
        else open.folder(node.folder, { background });
      };
      titleEl.addEventListener("click", (event) => {
        event.preventDefault();
        trigger(Boolean(event.ctrlKey || event.metaKey));
      });
      titleEl.addEventListener("mousedown", (event) => {
        if (event.button === 1) event.preventDefault();
      });
      titleEl.addEventListener("auxclick", (event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        trigger(true);
      });
    } else if (expandable) {
      // A group has no page of its own: its title folds it.
      titleEl.addEventListener("click", () => setClosed(!closed));
    }
    row.append(titleEl);
    el.append(row);
    if (expandable) {
      el.setAttribute("aria-expanded", String(!closed));
      if (closed) el.classList.add("closed");
      childBox = document.createElement("div");
      childBox.className = "ix-children";
      childBox.setAttribute("role", "group");
      el.append(childBox);
      // Closed branches are read and built when first opened.
      if (!closed) fill();
    }
    return el;
  }

  function space() {
    const el = document.createElement("span");
    el.className = "ix-twisty-space";
    return el;
  }

  return { render, clear: () => (++epoch, host.replaceChildren()) };
}
