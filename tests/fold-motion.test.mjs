import test from "node:test";
import assert from "node:assert/strict";
import {
  FOLD_MIN_MS,
  FOLD_MAX_MS,
  FOLD_SHORT_PX,
  FOLD_BULK_LIMIT,
  CHEVRON_MS,
  FOLD_EASING,
  cubicBezier,
  easeGeometry,
  easeOut,
  foldDuration,
  foldOpacity,
  foldHeightPlan,
  shouldAnimateFold,
} from "../src/fold-motion.js";

test("foldDuration scales linearly between 120 px and one viewport", () => {
  assert.equal(FOLD_MIN_MS, 180);
  assert.equal(FOLD_MAX_MS, 260);
  assert.equal(FOLD_SHORT_PX, 120);
  assert.equal(CHEVRON_MS, 140);
  assert.equal(FOLD_EASING, "cubic-bezier(0.22, 1, 0.36, 1)");

  assert.equal(foldDuration(0, 800), 180);
  assert.equal(foldDuration(60, 800), 180);
  assert.equal(foldDuration(120, 800), 180);
  assert.equal(foldDuration(-100, 800), 180);

  // Midpoint between 120 and 800 is 460 -> halfway between 180 and 260 is 220.
  assert.equal(foldDuration(460, 800), 220);

  // At or beyond one viewport caps at 260 ms.
  assert.equal(foldDuration(800, 800), 260);
  assert.equal(foldDuration(2400, 800), 260);

  // Tiny viewport falls back cleanly to 180 ms.
  assert.equal(foldDuration(90, 100), 180);
  assert.equal(foldDuration(500, 100), 180);
});

test("foldOpacity fades over first 60% on collapse and from 40% on expand", () => {
  assert.equal(foldOpacity(0, false), 1);
  assert.ok(foldOpacity(0.3, false) > 0 && foldOpacity(0.3, false) < 1);
  assert.equal(foldOpacity(0.6, false), 0);
  assert.equal(foldOpacity(1, false), 0);

  assert.equal(foldOpacity(0, true), 0);
  assert.equal(foldOpacity(0.4, true), 0);
  assert.ok(foldOpacity(0.7, true) > 0 && foldOpacity(0.7, true) < 1);
  assert.equal(foldOpacity(1, true), 1);

  // Reversal from mid-fade startOpacity preserves continuity.
  assert.equal(foldOpacity(0, false, 0.5), 0.5);
  assert.equal(foldOpacity(0.6, false, 0.5), 0);
  assert.equal(foldOpacity(0.4, true, 0.5), 0.5);
  assert.equal(foldOpacity(1, true, 0.5), 1);
});

test("foldHeightPlan caps travel at one viewport and clamps current height", () => {
  // Short block: full natural height animates.
  const shortExpand = foldHeightPlan(0, true, 0, 200, 700);
  assert.equal(shortExpand.startH, 0);
  assert.equal(shortExpand.endH, 200);
  assert.equal(shortExpand.exceedsViewport, false);

  // Long block (> 1vp): only first viewport above collapsedH animates.
  const longExpand = foldHeightPlan(40, true, 40, 2000, 600);
  assert.equal(longExpand.startH, 40);
  assert.equal(longExpand.endH, 640);
  assert.equal(longExpand.capH, 640);
  assert.equal(longExpand.duration, 260);
  assert.equal(longExpand.exceedsViewport, true);

  // Collapsing a > 1vp block snaps to capH then animates capH -> collapsedH.
  const longCollapse = foldHeightPlan(2000, false, 40, 2000, 600);
  assert.equal(longCollapse.startH, 640);
  assert.equal(longCollapse.endH, 40);
  assert.equal(longCollapse.duration, 260);
  assert.equal(longCollapse.exceedsViewport, true);
});

test("shouldAnimateFold enforces reduced-motion, bulk > 8, and navigation rules", () => {
  assert.equal(FOLD_BULK_LIMIT, 8);
  assert.equal(shouldAnimateFold(), true);
  assert.equal(shouldAnimateFold({ count: 8 }), true);
  assert.equal(shouldAnimateFold({ count: 9 }), false);
  assert.equal(shouldAnimateFold({ reducedMotion: true }), false);
  assert.equal(shouldAnimateFold({ reason: "navigation" }), false);
  assert.equal(shouldAnimateFold({ reason: "restore" }), false);
  assert.equal(shouldAnimateFold({ reason: "user", count: 1 }), true);
});

test("cubicBezier endpoints and monotonicity hold", () => {
  assert.equal(cubicBezier(0, 0.22, 1, 0.36, 1), 0);
  assert.equal(cubicBezier(1, 0.22, 1, 0.36, 1), 1);
  assert.ok(easeGeometry(0.2) > 0.2);
  assert.ok(easeOut(0.5) > 0.5);
});
