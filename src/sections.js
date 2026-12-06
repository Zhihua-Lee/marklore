import {
  animateFold,
  finishFoldMotion,
  shouldAnimateFold,
} from "./fold-motion.js";

// Marks the section under the pointer (the innermost one) and the one whose
// fold control has the keyboard focus, for the styles of its marker and rail.
// An index file's entries with pages under them fold the same way
// (folder-index-view.js) and are marked alike.
const FOLDING = ".note-section, .ix-item[aria-expanded]";
export function watchSections(host) {
  let over = null,
    focused = null;
  const mark = (now, next, name) => {
    if (next !== now) {
      now?.classList.remove(name);
      next?.classList.add(name);
    }
    return next;
  };
  host.addEventListener("pointerover", (event) => {
    const section = event.target.closest?.(FOLDING);
    over = mark(
      over,
      section && host.contains(section) ? section : null,
      "section-hover",
    );
  });
  host.addEventListener(
    "pointerleave",
    () => (over = mark(over, null, "section-hover")),
  );
  host.addEventListener("focusin", (event) => {
    const control = event.target.closest?.(
      ".fold, .section-rail, .ix-twisty, .ix-rail",
    );
    focused = mark(
      focused,
      control?.matches(":focus-visible") ? control.closest(FOLDING) : null,
      "section-focus",
    );
  });
  host.addEventListener(
    "focusout",
    () => (focused = mark(focused, null, "section-focus")),
  );
}
export function setSectionCollapsed(section, collapsed, options = {}) {
  finishFoldMotion(section);
  const heading = section.firstElementChild;
  const body = section.querySelector(":scope > .section-body");
  const fold = heading?.querySelector(".fold");
  const rail = section.querySelector(":scope > .section-rail");
  const applyState = () => {
    section.classList.toggle("collapsed", collapsed);
    if (fold) {
      fold.textContent = collapsed ? "▸" : "▾";
      fold.setAttribute("aria-expanded", String(!collapsed));
    }
    if (rail) rail.setAttribute("aria-expanded", String(!collapsed));
  };

  const count = options.count ?? 1;
  const reason = options.reason ?? "user";
  const wasCollapsed = section.classList.contains("collapsed");
  if (
    !options.animate ||
    !body ||
    wasCollapsed === collapsed ||
    !shouldAnimateFold({ count, reason })
  ) {
    applyState();
    if (options.scroller?.isConnected) {
      if (options.anchorMode === "top0") options.scroller.scrollTop = 0;
      else if (options.anchorTop != null && (options.anchor || heading)) {
        const anchorEl = options.anchor || heading;
        const curTop =
          anchorEl.getBoundingClientRect().top -
          options.scroller.getBoundingClientRect().top;
        const delta = curTop - options.anchorTop;
        if (Math.abs(delta) > 0.25) options.scroller.scrollTop += delta;
      }
    }
    options.onDone?.();
    return false;
  }

  const anchorEl = options.anchor || heading;
  const anchorTop =
    options.anchorTop != null
      ? options.anchorTop
      : options.scroller && anchorEl
        ? anchorEl.getBoundingClientRect().top -
          options.scroller.getBoundingClientRect().top
        : null;
  const beforeBodyH = wasCollapsed ? 0 : body.getBoundingClientRect().height;
  const beforeMb = heading
    ? parseFloat(getComputedStyle(heading).marginBottom) || 0
    : 0;

  applyState();

  if (!collapsed) {
    const naturalH = body.getBoundingClientRect().height;
    const openMb = heading
      ? parseFloat(getComputedStyle(heading).marginBottom) || 0
      : 0;
    const extraAnims =
      heading && openMb > 0
        ? [
            {
              el: heading,
              keyframes: [
                { marginBottom: "0px" },
                { marginBottom: `${openMb}px` },
              ],
            },
          ]
        : [];
    return animateFold({
      key: section,
      clipEl: body,
      fadeEls: [body],
      extraAnims,
      expanded: true,
      collapsedH: 0,
      naturalH,
      clipXVisible: true,
      scroller: options.scroller || null,
      anchor: anchorEl,
      anchorTop,
      anchorMode: options.anchorMode || "pin",
      count,
      reason,
      onDone: options.onDone,
    });
  }

  const extraAnims =
    heading && beforeMb > 0
      ? [
          {
            el: heading,
            keyframes: [
              { marginBottom: `${beforeMb}px` },
              { marginBottom: "0px" },
            ],
          },
        ]
      : [];
  return animateFold({
    key: section,
    clipEl: body,
    fadeEls: [body],
    extraAnims,
    expanded: false,
    collapsedH: 0,
    naturalH: beforeBodyH,
    clipXVisible: true,
    scroller: options.scroller || null,
    anchor: anchorEl,
    anchorTop,
    anchorMode: options.anchorMode || "pin",
    count,
    reason,
    onDone: options.onDone,
  });
}
