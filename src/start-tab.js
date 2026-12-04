export const TAB_LIMIT = 100;

export function isStartTab(doc) {
  return doc?.kind === "start";
}

export function findStartTab(tabs) {
  return tabs.find(isStartTab) || null;
}

export function noteTabCount(tabs) {
  return tabs.filter((t) => !isStartTab(t)).length;
}

export function canOpenNoteTab(tabs, limit = TAB_LIMIT) {
  return noteTabCount(tabs) < limit;
}

export function openStartTabEntry(tabs, createDoc) {
  if (noteTabCount(tabs) === 0) return { action: "noop", tab: null };
  const existing = findStartTab(tabs);
  if (existing) return { action: "switch", tab: existing };
  const doc = createDoc();
  doc.kind = "start";
  doc.groupId = null;
  tabs.push(doc);
  return { action: "created", tab: doc };
}

export function placeTab(
  tabs,
  doc,
  { replaceStart = null, insertAfter = null, insertDefault } = {},
) {
  const replaceIdx = replaceStart ? tabs.indexOf(replaceStart) : -1;
  if (replaceIdx >= 0) {
    doc.groupId = null;
    tabs.splice(replaceIdx, 1, doc);
    return { placed: true, replacedStart: true, index: replaceIdx };
  }
  const afterIdx = insertAfter ? tabs.indexOf(insertAfter) : -1;
  if (afterIdx >= 0) {
    doc.groupId = null;
    tabs.splice(afterIdx + 1, 0, doc);
    return { placed: true, replacedStart: false, index: afterIdx + 1 };
  }
  if (insertDefault) insertDefault(doc);
  else tabs.push(doc);
  return { placed: true, replacedStart: false, index: tabs.indexOf(doc) };
}

export function removeStartTab(tabs, startTab) {
  if (!startTab) return false;
  const idx = tabs.indexOf(startTab);
  if (idx < 0) return false;
  tabs.splice(idx, 1);
  return true;
}

export function collapseIfOnlyStart(tabs) {
  if (tabs.length > 0 && tabs.every(isStartTab)) {
    tabs.length = 0;
    return true;
  }
  return false;
}

export function shouldPersistTab(doc, isDirty) {
  if (!doc || isStartTab(doc)) return false;
  if (
    !doc.fileId &&
    !doc.generated &&
    !isDirty(doc) &&
    !String(doc.text || "").trim()
  )
    return false;
  return true;
}

export function sessionActiveKey(tabs, active, lastNote, isDirty) {
  if (active && !isStartTab(active) && shouldPersistTab(active, isDirty))
    return active.path || active.id;
  if (
    lastNote &&
    tabs.includes(lastNote) &&
    !isStartTab(lastNote) &&
    shouldPersistTab(lastNote, isDirty)
  )
    return lastNote.path || lastNote.id;
  return null;
}
