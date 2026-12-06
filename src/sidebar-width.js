// The library sidebar's width: dragged on its inner edge or set with the
// keys on that handle, kept in the settings, never animated.
export const SIDEBAR_WIDTH = 224;
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 400;
// What the reading area keeps beside the docks.
export const READING_MIN = 520;
const GRID = 4;
const SNAP = 8;

// The widest the sidebar may be beside the other dock in this window.
export function maxSidebarWidth(viewport, otherDock = 0) {
  return Math.max(
    SIDEBAR_MIN,
    Math.min(SIDEBAR_MAX, viewport - otherDock - READING_MIN),
  );
}
export function clampSidebarWidth(width, max = SIDEBAR_MAX) {
  return Math.min(max, Math.max(SIDEBAR_MIN, Math.round(width)));
}
// While dragging: within 8 px of the width where the reading column starts
// to shrink (`columnAt`), held there; else as dragged.
export function dragSidebarWidth(width, { max = SIDEBAR_MAX, columnAt } = {}) {
  if (columnAt != null && Math.abs(width - columnAt) <= SNAP)
    return clampSidebarWidth(Math.floor(columnAt), max);
  return clampSidebarWidth(width, max);
}
// On release: on the 4 px grid, except when held at the column's width
// (then on the grid just below it, so the column keeps its width).
export function releaseSidebarWidth(
  width,
  { max = SIDEBAR_MAX, columnAt } = {},
) {
  if (columnAt != null && Math.abs(width - columnAt) <= SNAP)
    return clampSidebarWidth(Math.floor(columnAt / GRID) * GRID, max);
  const snapped = Math.round(width / GRID) * GRID;
  return clampSidebarWidth(
    snapped > max ? Math.floor(max / GRID) * GRID : snapped,
    max,
  );
}
// The keys on the focused handle: ←/→ 16 px, with Shift 48 px, Home back
// to the default. Null for any other key.
export function keySidebarWidth(width, key, shift, max = SIDEBAR_MAX) {
  if (key === "Home") return clampSidebarWidth(SIDEBAR_WIDTH, max);
  const step = shift ? 48 : 16;
  if (key === "ArrowLeft") return clampSidebarWidth(width - step, max);
  if (key === "ArrowRight") return clampSidebarWidth(width + step, max);
  return null;
}
// Where the reading column starts to shrink as the sidebar widens: the
// sidebar's width now, plus the blank margin beside the column, less what
// the column already lacks of its full width. Null without a column.
export function columnShrinkWidth({ sidebar, room, column, full }) {
  if (!(room > 0) || !(column > 0)) return null;
  const lack = Number.isFinite(full) ? Math.max(0, full - column) : 0;
  return sidebar + Math.max(0, room - column) - lack;
}

// The handle on the sidebar's inner edge. `apply(width)` shows a width
// (null: the default), `save(width)` keeps it; `capture`/`restore` hold the
// reading place across the reflow.
export function wireSidebarWidth({
  handle,
  sidebar,
  otherDock,
  getWidth,
  apply,
  save,
  capture = () => {},
  restore = () => {},
}) {
  const max = () =>
    maxSidebarWidth(
      window.innerWidth,
      otherDock && !otherDock.hidden ? otherDock.offsetWidth : 0,
    );
  const column = () => {
    const prose = [...document.querySelectorAll(".prose")].find(
      (el) => el.offsetParent && el.parentElement,
    );
    if (!prose) return null;
    const style = getComputedStyle(prose);
    const pad =
      style.boxSizing === "content-box"
        ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        : 0;
    // The room inside the reader's padding: with the page-drawn scrollbar
    // the reader keeps the native bar's 8 px gutter as padding.
    const parent = getComputedStyle(prose.parentElement);
    return columnShrinkWidth({
      sidebar: sidebar.offsetWidth,
      room:
        prose.parentElement.clientWidth -
        parseFloat(parent.paddingLeft) -
        parseFloat(parent.paddingRight),
      column: prose.getBoundingClientRect().width,
      full: parseFloat(style.maxWidth) + pad,
    });
  };
  const label = (width) => {
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuemax", String(max()));
  };
  let drag = null,
    frame = 0,
    pending = null;
  const paint = () => {
    frame = 0;
    if (pending == null) return;
    apply(pending);
    label(pending);
  };
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    capture();
    drag = {
      x: event.clientX,
      start: sidebar.offsetWidth,
      max: max(),
      columnAt: column(),
    };
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("dragging");
    document.documentElement.classList.add("resizing-sidebar");
  });
  handle.addEventListener("pointermove", (event) => {
    if (!drag) return;
    pending = dragSidebarWidth(drag.start + event.clientX - drag.x, drag);
    if (!frame) frame = requestAnimationFrame(paint);
  });
  const end = (event) => {
    if (!drag) return;
    cancelAnimationFrame(frame);
    frame = 0;
    const width = releaseSidebarWidth(
      drag.start + (event.clientX ?? drag.x) - drag.x,
      drag,
    );
    drag = null;
    pending = null;
    handle.classList.remove("dragging");
    document.documentElement.classList.remove("resizing-sidebar");
    set(width);
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  const set = (width) => {
    apply(width);
    label(width);
    save(width);
    restore();
  };
  handle.addEventListener("dblclick", () => {
    capture();
    set(SIDEBAR_WIDTH);
  });
  handle.addEventListener("keydown", (event) => {
    const width = keySidebarWidth(
      sidebar.offsetWidth || getWidth(),
      event.key,
      event.shiftKey,
      max(),
    );
    if (width == null) return;
    event.preventDefault();
    capture();
    set(width);
  });
  // A narrower window keeps the reading area: the width shown is held to
  // what fits, the setting unchanged.
  const fit = () => {
    const width = Math.min(getWidth(), max());
    apply(width);
    label(width);
  };
  window.addEventListener("resize", fit);
  handle.setAttribute("aria-valuemin", String(SIDEBAR_MIN));
  fit();
  return { fit };
}
