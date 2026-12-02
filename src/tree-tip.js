// The library tree's tooltip: a row's full title, with where it is in its
// library, when the row is cut short. After 500 ms under the pointer, at
// once on keyboard focus; gone on leaving, a click, a scroll or a key.
const DELAY = 500;
const GAP = 8;
const MARGIN = 12;

// A row clipped by its width (a pixel of rounding aside).
export const clipped = ({ scrollWidth, clientWidth }) =>
  scrollWidth - clientWidth > 1;

// Where the tip goes: below the anchor, left-aligned with its text, above it
// when there is no room below, kept 12 px inside the window.
export function placeTip(anchor, tip, view) {
  let left = anchor.left;
  let top = anchor.bottom + GAP;
  if (top + tip.height > view.height - MARGIN)
    top = Math.max(MARGIN, anchor.top - GAP - tip.height);
  left = Math.max(MARGIN, Math.min(left, view.width - MARGIN - tip.width));
  return { left: Math.round(left), top: Math.round(top) };
}

// describe(target) gives { anchor, title, path } for the element under the
// pointer or in focus, or null when it has nothing to show.
export function wireTreeTip({ tree, describe }) {
  const tip = document.createElement("div");
  tip.className = "tree-tip";
  tip.id = "tree-tip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  const titleLine = document.createElement("div");
  titleLine.className = "tree-tip-title";
  const pathLine = document.createElement("div");
  pathLine.className = "tree-tip-path";
  tip.append(titleLine, pathLine);
  document.body.append(tip);
  let timer = 0,
    pending = null,
    shownFor = null;
  const hide = () => {
    clearTimeout(timer);
    timer = 0;
    if (shownFor) shownFor.removeAttribute("aria-describedby");
    shownFor = null;
    tip.hidden = true;
  };
  const show = (target) => {
    const info = target.isConnected && describe(target);
    if (!info) return hide();
    titleLine.textContent = info.title;
    pathLine.textContent = info.path || "";
    pathLine.hidden = !info.path;
    tip.hidden = false;
    const at = placeTip(
      info.anchor.getBoundingClientRect(),
      tip.getBoundingClientRect(),
      { width: innerWidth, height: innerHeight },
    );
    tip.style.left = at.left + "px";
    tip.style.top = at.top + "px";
    shownFor = target;
    target.setAttribute("aria-describedby", tip.id);
  };
  const rowOf = (el) =>
    el?.closest?.(".tree-missing, button.file, details.folder > summary");
  tree.addEventListener("pointerover", (event) => {
    const row = rowOf(event.target);
    // Ctrl held asks for the note's preview instead.
    if (event.ctrlKey || event.metaKey) return hide();
    if (!row || row === shownFor || (timer && row === pending)) return;
    hide();
    pending = row;
    timer = setTimeout(() => {
      timer = 0;
      if (row.matches(":hover")) show(row);
    }, DELAY);
  });
  tree.addEventListener("pointerout", (event) => {
    const row = rowOf(event.target);
    if (!row || row.contains(event.relatedTarget)) return;
    pending = null;
    hide();
  });
  tree.addEventListener("focusin", (event) => {
    const row = rowOf(event.target);
    if (row?.matches(":focus-visible")) show(row);
    else hide();
  });
  tree.addEventListener("focusout", hide);
  tree.addEventListener("pointerdown", hide, true);
  tree.addEventListener("scroll", hide, true);
  // A key hides it; one that moves the focus shows the next row's.
  document.addEventListener("keydown", hide, true);
  window.addEventListener("blur", hide);
  return { hide };
}
