import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  TAB_LIMIT,
  isStartTab,
  findStartTab,
  noteTabCount,
  canOpenNoteTab,
  openStartTabEntry,
  placeTab,
  removeStartTab,
  collapseIfOnlyStart,
  shouldPersistTab,
  sessionActiveKey,
} from "../src/start-tab.js";
import { normalizeGroups, moveGroupedTab } from "../src/tab-groups.js";
import { defaultSavePath } from "../desktop/save-path.mjs";

const note = (id, extra = {}) => ({
  id,
  fileId: id,
  path: `C:/notes/${id}.md`,
  name: `${id}.md`,
  text: `# ${id}`,
  base: `# ${id}`,
  ...extra,
});

const start = (id = "start") => ({
  id,
  kind: "start",
  name: "起始页",
  groupId: null,
});

test("start tab is a singleton and a no-op with 0 note tabs", () => {
  const tabs = [];
  const empty = openStartTabEntry(tabs, () => start("s0"));
  assert.equal(empty.action, "noop");
  assert.equal(tabs.length, 0);

  tabs.push(note("a"));
  const first = openStartTabEntry(tabs, () => start("s1"));
  assert.equal(first.action, "created");
  assert.equal(tabs.length, 2);
  assert.equal(findStartTab(tabs)?.id, "s1");

  const second = openStartTabEntry(tabs, () => start("s2"));
  assert.equal(second.action, "switch");
  assert.equal(second.tab.id, "s1");
  assert.equal(tabs.filter(isStartTab).length, 1);
});

test("opening from start tab replaces in place, inserts after on background, or removes on duplicate", () => {
  const s = start("s1");
  const tabs = [note("a"), s, note("b")];
  const c = note("c");
  const placed = placeTab(tabs, c, { replaceStart: s });
  assert.deepEqual(placed, { placed: true, replacedStart: true, index: 1 });
  assert.deepEqual(
    tabs.map((t) => t.id),
    ["a", "c", "b"],
  );

  // Middle/Ctrl-click inserts right after start tab while keeping start tab.
  const s2 = start("s2");
  const bgTabs = [note("a"), s2, note("b")];
  const d = note("d");
  const bgPlaced = placeTab(bgTabs, d, { insertAfter: s2 });
  assert.deepEqual(bgPlaced, { placed: true, replacedStart: false, index: 2 });
  assert.deepEqual(
    bgTabs.map((t) => t.id),
    ["a", "s2", "d", "b"],
  );

  // Switching to an already-open note removes the start tab without duplicating.
  assert.equal(removeStartTab(bgTabs, s2), true);
  assert.deepEqual(
    bgTabs.map((t) => t.id),
    ["a", "d", "b"],
  );
});

test("100-tab cap excludes the start tab", () => {
  const tabs = Array.from({ length: TAB_LIMIT }, (_, i) => note(`n${i}`));
  assert.equal(noteTabCount(tabs), TAB_LIMIT);
  assert.equal(canOpenNoteTab(tabs), false);

  // Opening the start tab still succeeds when 100 note tabs are open.
  const res = openStartTabEntry(tabs, () => start("s"));
  assert.equal(res.action, "created");
  assert.equal(tabs.length, TAB_LIMIT + 1);
  assert.equal(noteTabCount(tabs), TAB_LIMIT);
  assert.equal(canOpenNoteTab(tabs), false);
});

test("closing the last note tab collapses any remaining start tab", () => {
  const tabs = [note("a"), start("s")];
  assert.equal(collapseIfOnlyStart(tabs), false);
  tabs.shift();
  assert.equal(collapseIfOnlyStart(tabs), true);
  assert.equal(tabs.length, 0);
});

test("session persistence skips start tab and empty untouched untitled notes, but keeps dirty drafts", () => {
  const dirty = (d) => !d.generated && !isStartTab(d) && d.text !== d.base;
  const s = start("s");
  const emptyUntitled = {
    id: "u1",
    fileId: null,
    name: "未命名.md",
    text: "",
    base: "",
  };
  const templateUntitled = {
    id: "u2",
    fileId: null,
    name: "未命名.md",
    text: "---\ntitle: \n---\n\n",
    base: "---\ntitle: \n---\n\n",
  };
  const dirtyUntitled = {
    id: "u3",
    fileId: null,
    name: "未命名.md",
    text: "# Draft",
    base: "",
  };
  const saved = note("a");
  const tabs = [s, emptyUntitled, templateUntitled, dirtyUntitled, saved];

  assert.equal(shouldPersistTab(s, dirty), false);
  assert.equal(shouldPersistTab(emptyUntitled, dirty), false);
  assert.equal(shouldPersistTab(templateUntitled, dirty), true);
  assert.equal(shouldPersistTab(dirtyUntitled, dirty), true);
  assert.equal(shouldPersistTab(saved, dirty), true);

  assert.equal(sessionActiveKey(tabs, s, saved, dirty), saved.path);
  assert.equal(sessionActiveKey(tabs, emptyUntitled, null, dirty), null);
});

test("start tab never joins a tab group", () => {
  const s = start("s");
  s.groupId = "g1";
  const a = note("a", { groupId: "g1" });
  const tabs = [a, s];
  const groups = [
    { id: "g1", name: "Group", color: "green", collapsed: false },
  ];
  normalizeGroups(tabs, groups);
  assert.equal(s.groupId, null);

  moveGroupedTab(tabs, "s", "a", "g1");
  assert.equal(s.groupId, null);
});

test("defaultSavePath uses active note folder, else first library root, else bare filename", () => {
  assert.equal(
    defaultSavePath(
      "未命名.md",
      {
        filePath: path.join("C:", "notes", "sub", "active.md"),
        rootPath: path.join("C:", "library"),
      },
      path,
    ),
    path.join("C:", "notes", "sub", "未命名.md"),
  );
  assert.equal(
    defaultSavePath(
      "未命名.md",
      {
        filePath: null,
        rootPath: path.join("C:", "library"),
      },
      path,
    ),
    path.join("C:", "library", "未命名.md"),
  );
  assert.equal(
    defaultSavePath("未命名.md", { filePath: null, rootPath: null }, path),
    "未命名.md",
  );
});
