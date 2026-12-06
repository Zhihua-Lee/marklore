// Shared continuous collapse/expand motion for sections, <details>,
// long code blocks, folder index groups, and library tree items.

export const FOLD_MIN_MS = 180;
export const FOLD_MAX_MS = 260;
export const FOLD_SHORT_PX = 120;
export const FOLD_BULK_LIMIT = 8;
export const CHEVRON_MS = 140;
export const FOLD_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function cubicBezier(t, x1, y1, x2, y2) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const sample = (u, a, b) => {
    const v = 1 - u;
    return 3 * v * v * u * a + 3 * v * u * u * b + u * u * u;
  };
  let low = 0;
  let high = 1;
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) * 0.5;
    if (sample(mid, x1, x2) < t) low = mid;
    else high = mid;
  }
  return sample((low + high) * 0.5, y1, y2);
}

export const easeGeometry = (t) => cubicBezier(t, 0.22, 1, 0.36, 1);
export const easeOut = (t) => cubicBezier(t, 0, 0, 0.58, 1);

export function foldDuration(distancePx, viewportH) {
  const vp = Math.max(viewportH || 0, FOLD_SHORT_PX);
  const d = Math.min(Math.abs(distancePx || 0), vp);
  if (d <= FOLD_SHORT_PX || vp <= FOLD_SHORT_PX + 1) return FOLD_MIN_MS;
  if (d >= vp) return FOLD_MAX_MS;
  const frac = clamp((d - FOLD_SHORT_PX) / (vp - FOLD_SHORT_PX), 0, 1);
  return Math.round(FOLD_MIN_MS + (FOLD_MAX_MS - FOLD_MIN_MS) * frac);
}

export function foldOpacity(rawT, expanding, startOpacity = expanding ? 0 : 1) {
  const t = clamp(rawT, 0, 1);
  if (expanding) {
    const u = clamp((t - 0.4) / 0.6, 0, 1);
    return startOpacity + (1 - startOpacity) * easeOut(u);
  }
  const u = clamp(t / 0.6, 0, 1);
  return startOpacity * (1 - easeOut(u));
}

export function foldHeightPlan(
  curH,
  targetExpanded,
  collapsedH,
  naturalH,
  viewportH,
) {
  const col = Math.max(0, collapsedH || 0);
  const maxNat = Math.max(naturalH || 0, col);
  const vp = Math.max(viewportH || 0, FOLD_SHORT_PX);
  const capH = Math.min(col + vp, maxNat);
  const startH = clamp(curH ?? (targetExpanded ? col : capH), col, capH);
  const endH = targetExpanded ? capH : col;
  const duration = foldDuration(Math.abs(endH - startH), viewportH);
  return {
    startH,
    endH,
    capH,
    duration,
    exceedsViewport: maxNat > capH + 0.5,
  };
}

export function shouldAnimateFold({
  reducedMotion = false,
  count = 1,
  reason = "user",
} = {}) {
  if (reducedMotion) return false;
  if (reason === "navigation" || reason === "restore") return false;
  if (count > FOLD_BULK_LIMIT) return false;
  return true;
}

export function prefersReducedMotion() {
  return Boolean(
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
  );
}

const activeByKey = new Map();
let rafId = 0;
let listenersInstalled = false;
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);

function installInputListeners() {
  if (listenersInstalled || typeof document === "undefined") return;
  listenersInstalled = true;
  const onInput = (event) => {
    if (!activeByKey.size) return;
    if (event.type === "keydown" && MODIFIER_KEYS.has(event.key)) return;
    finishAllFoldMotions();
  };
  document.addEventListener("pointerdown", onInput, {
    capture: true,
    passive: true,
  });
  document.addEventListener("keydown", onInput, {
    capture: true,
    passive: true,
  });
  document.addEventListener("wheel", onInput, {
    capture: true,
    passive: true,
  });
}

function pinEntryAnchor(entry) {
  const { scroller, anchor, anchorTop, anchorMode } = entry;
  if (!scroller?.isConnected) return;
  if (
    entry.lastScrollTop != null &&
    Math.abs(scroller.scrollTop - entry.lastScrollTop) > 2
  ) {
    entry.scrollMoved = true;
    return;
  }
  if (anchorMode === "top0") {
    if (scroller.scrollTop !== 0) scroller.scrollTop = 0;
    entry.lastScrollTop = scroller.scrollTop;
    return;
  }
  if (!anchor?.isConnected || anchorTop == null) {
    entry.lastScrollTop = scroller.scrollTop;
    return;
  }
  const curTop =
    anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const delta = curTop - anchorTop;
  if (Math.abs(delta) > 0.25) scroller.scrollTop += delta;
  entry.lastScrollTop = scroller.scrollTop;
}

function tickAnchors() {
  rafId = 0;
  for (const entry of [...activeByKey.values()]) {
    if (!entry.key.isConnected || !entry.clipEl.isConnected) {
      finishEntry(entry);
      continue;
    }
    pinEntryAnchor(entry);
    if (entry.scrollMoved) finishEntry(entry);
  }
  if (activeByKey.size) {
    rafId = requestAnimationFrame(tickAnchors);
  }
}

function scheduleAnchorTick() {
  if (
    !rafId &&
    activeByKey.size &&
    typeof requestAnimationFrame === "function"
  ) {
    rafId = requestAnimationFrame(tickAnchors);
  }
}

function clearScrollerFlagIfUnused(scroller) {
  if (!scroller) return;
  for (const entry of activeByKey.values()) {
    if (entry.scroller === scroller) return;
  }
  delete scroller.dataset.foldAnimating;
}

function finishEntry(entry) {
  if (entry.done) return;
  entry.done = true;
  activeByKey.delete(entry.key);
  for (const anim of entry.animations) {
    try {
      anim.cancel();
    } catch {
      /* Element detached or animation already ended. */
    }
  }
  entry.onBeforeAttr?.();
  try {
    entry.key.removeAttribute("data-fold-animating");
    entry.clipEl.removeAttribute("data-fold-clip");
    entry.onDone?.();
  } finally {
    entry.onAfterAttr?.();
  }
  clearScrollerFlagIfUnused(entry.scroller);
  if (!entry.scrollMoved) pinEntryAnchor(entry);
}

export function finishFoldMotion(key) {
  const entry = activeByKey.get(key);
  if (entry) finishEntry(entry);
}

export function finishAllFoldMotions() {
  for (const entry of [...activeByKey.values()]) finishEntry(entry);
}

export function hasActiveFoldMotion() {
  return activeByKey.size > 0;
}

export function animateFold({
  key,
  clipEl,
  fadeEls = [],
  extraAnims = [],
  expanded,
  collapsedH = 0,
  naturalH,
  curH = null,
  scroller = null,
  anchor = null,
  anchorTop = null,
  anchorMode = "pin",
  fadeOpacity = true,
  clipXVisible = false,
  onBeforeAttr = null,
  onAfterAttr = null,
  onDone = null,
  reducedMotion = prefersReducedMotion(),
  count = 1,
  reason = "user",
}) {
  if (!key || !clipEl) {
    onDone?.();
    return false;
  }
  if (activeByKey.has(key)) finishFoldMotion(key);

  const resolvedAnchorTop =
    anchorTop != null
      ? anchorTop
      : scroller && anchor?.isConnected
        ? anchor.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top
        : null;

  const finishImmediate = () => {
    onBeforeAttr?.();
    try {
      onDone?.();
    } finally {
      onAfterAttr?.();
    }
    if (scroller?.isConnected) {
      if (anchorMode === "top0") scroller.scrollTop = 0;
      else if (anchor?.isConnected && resolvedAnchorTop != null) {
        const curTop =
          anchor.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top;
        const delta = curTop - resolvedAnchorTop;
        if (Math.abs(delta) > 0.25) scroller.scrollTop += delta;
      }
    }
    return false;
  };

  if (
    !shouldAnimateFold({ reducedMotion, count, reason }) ||
    typeof clipEl.animate !== "function"
  ) {
    return finishImmediate();
  }

  const vp = scroller?.clientHeight || globalThis.innerHeight || 720;
  const initialH = curH ?? (expanded ? collapsedH : naturalH);
  const plan = foldHeightPlan(initialH, expanded, collapsedH, naturalH, vp);
  if (Math.abs(plan.endH - plan.startH) < 0.5) {
    return finishImmediate();
  }

  installInputListeners();
  onBeforeAttr?.();
  try {
    key.setAttribute(
      "data-fold-animating",
      expanded ? "expanding" : "collapsing",
    );
    clipEl.setAttribute("data-fold-clip", clipXVisible ? "y" : "box");
  } finally {
    onAfterAttr?.();
  }
  if (scroller) scroller.dataset.foldAnimating = "1";

  const animations = [];
  const heightAnim = clipEl.animate(
    [{ height: `${plan.startH}px` }, { height: `${plan.endH}px` }],
    { duration: plan.duration, easing: FOLD_EASING, fill: "forwards" },
  );
  animations.push(heightAnim);

  if (fadeOpacity) {
    const opacityFrames = expanded
      ? [
          { opacity: 0, offset: 0 },
          { opacity: 0, offset: 0.4, easing: "ease-out" },
          { opacity: 1, offset: 1 },
        ]
      : [
          { opacity: 1, offset: 0, easing: "ease-out" },
          { opacity: 0, offset: 0.6 },
          { opacity: 0, offset: 1 },
        ];
    for (const el of fadeEls) {
      if (!el?.animate) continue;
      animations.push(
        el.animate(opacityFrames, {
          duration: plan.duration,
          fill: "forwards",
        }),
      );
    }
  }

  for (const extra of extraAnims) {
    if (!extra?.el?.animate) continue;
    animations.push(
      extra.el.animate(extra.keyframes, {
        duration: plan.duration,
        easing: FOLD_EASING,
        fill: "forwards",
        ...extra.options,
      }),
    );
  }

  const entry = {
    key,
    clipEl,
    scroller,
    anchor,
    anchorTop: resolvedAnchorTop,
    anchorMode,
    lastScrollTop: null,
    scrollMoved: false,
    animations,
    onBeforeAttr,
    onAfterAttr,
    onDone,
    done: false,
  };
  activeByKey.set(key, entry);
  heightAnim.onfinish = () => finishEntry(entry);
  heightAnim.oncancel = () => {
    if (!entry.done) finishEntry(entry);
  };

  pinEntryAnchor(entry);
  scheduleAnchorTick();
  return true;
}

export function measureClosedDetailsHeight(details, summary) {
  const cs = getComputedStyle(details);
  const scs = getComputedStyle(summary);
  const padTop = parseFloat(cs.paddingTop) || 0;
  const padBot = parseFloat(cs.paddingBottom) || 0;
  const bdrTop = parseFloat(cs.borderTopWidth) || 0;
  const bdrBot = parseFloat(cs.borderBottomWidth) || 0;
  const mTop = padTop > 0 || bdrTop > 0 ? parseFloat(scs.marginTop) || 0 : 0;
  const mBot = padBot > 0 || bdrBot > 0 ? parseFloat(scs.marginBottom) || 0 : 0;
  return (
    summary.getBoundingClientRect().height +
    padTop +
    padBot +
    bdrTop +
    bdrBot +
    mTop +
    mBot
  );
}

export function toggleDetailsFold(
  details,
  targetOpen,
  { scroller = null, reason = "user", onStateChange = null } = {},
) {
  if (!details) return false;
  finishFoldMotion(details);
  const summary = details.querySelector(":scope > summary");
  if (
    !summary ||
    !shouldAnimateFold({ reducedMotion: prefersReducedMotion(), reason })
  ) {
    details.removeAttribute("data-fold-closing");
    details.open = Boolean(targetOpen);
    onStateChange?.(details, Boolean(targetOpen));
    return false;
  }

  const anchorTop = scroller
    ? summary.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    : null;
  const fadeEls = [...details.children].filter((c) => c !== summary);

  if (targetOpen) {
    const closedH = details.getBoundingClientRect().height;
    details.removeAttribute("data-fold-closing");
    details.open = true;
    const naturalH = details.getBoundingClientRect().height;
    onStateChange?.(details, true);
    return animateFold({
      key: details,
      clipEl: details,
      fadeEls,
      expanded: true,
      collapsedH: closedH,
      naturalH,
      scroller,
      anchor: summary,
      anchorTop,
    });
  }

  const naturalH = details.getBoundingClientRect().height;
  const closedH = measureClosedDetailsHeight(details, summary);
  details.setAttribute("data-fold-closing", "");
  onStateChange?.(details, false);
  return animateFold({
    key: details,
    clipEl: details,
    fadeEls,
    expanded: false,
    collapsedH: closedH,
    naturalH,
    scroller,
    anchor: summary,
    anchorTop,
    onDone: () => {
      details.removeAttribute("data-fold-closing");
      details.open = false;
    },
  });
}

export function wireDetailsFold(
  host,
  {
    scroller = null,
    selector = "details",
    ignore = null,
    onToggle = null,
  } = {},
) {
  if (!host) return;
  host.addEventListener("click", (event) => {
    const summary = event.target.closest?.("summary");
    if (!summary || !host.contains(summary)) return;
    const details = summary.parentElement;
    if (
      !details ||
      details.tagName !== "DETAILS" ||
      details.firstElementChild !== summary ||
      !details.matches(selector)
    )
      return;
    if (
      event.target !== summary &&
      event.target.closest?.("a, button, input, select, textarea")
    )
      return;
    if (ignore?.(details, event)) return;
    event.preventDefault();
    const targetOpen = !(
      details.open && !details.hasAttribute("data-fold-closing")
    );
    const resolvedScroller =
      typeof scroller === "function" ? scroller(details) : scroller;
    toggleDetailsFold(details, targetOpen, {
      scroller: resolvedScroller,
      onStateChange: onToggle,
    });
  });
}
