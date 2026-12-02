import test from "node:test";
import assert from "node:assert/strict";
import { clipped, placeTip } from "../src/tree-tip.js";

test("a row counts as cut short only when its text overflows by more than a pixel", () => {
  assert.equal(clipped({ scrollWidth: 180, clientWidth: 180 }), false);
  assert.equal(clipped({ scrollWidth: 181, clientWidth: 180 }), false);
  assert.equal(clipped({ scrollWidth: 240, clientWidth: 180 }), true);
});

test("the tip goes 8 px below its row, above it when there is no room, 12 px inside the window", () => {
  const view = { width: 1280, height: 720 };
  const tip = { width: 300, height: 40 };
  assert.deepEqual(placeTip({ left: 30, top: 100, bottom: 126 }, tip, view), {
    left: 30,
    top: 134,
  });
  assert.deepEqual(placeTip({ left: 30, top: 680, bottom: 706 }, tip, view), {
    left: 30,
    top: 632,
  });
  assert.deepEqual(placeTip({ left: 1100, top: 100, bottom: 126 }, tip, view), {
    left: 968,
    top: 134,
  });
  assert.deepEqual(placeTip({ left: 2, top: 0, bottom: 20 }, tip, view), {
    left: 12,
    top: 28,
  });
});
