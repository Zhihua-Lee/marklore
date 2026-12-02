import test from "node:test";
import assert from "node:assert/strict";
import {
  SIDEBAR_WIDTH,
  clampSidebarWidth,
  columnShrinkWidth,
  dragSidebarWidth,
  keySidebarWidth,
  maxSidebarWidth,
  releaseSidebarWidth,
} from "../src/sidebar-width.js";

test("the sidebar's widest: 400, or what leaves 520 px beside the other dock", () => {
  assert.equal(maxSidebarWidth(1920, 224), 400);
  assert.equal(maxSidebarWidth(1280, 224), 400);
  assert.equal(maxSidebarWidth(1000, 224), 256);
  assert.equal(maxSidebarWidth(1000, 0), 400);
  // Never below the narrowest.
  assert.equal(maxSidebarWidth(700, 224), 180);
});

test("widths are held between 180 and the widest, in whole pixels", () => {
  assert.equal(clampSidebarWidth(100), 180);
  assert.equal(clampSidebarWidth(250.4), 250);
  assert.equal(clampSidebarWidth(600, 300), 300);
});

test("released on the 4 px grid; within 8 px of the column's width, just below it", () => {
  assert.equal(releaseSidebarWidth(229), 228);
  assert.equal(releaseSidebarWidth(231), 232);
  assert.equal(releaseSidebarWidth(399, { max: 398 }), 396);
  assert.equal(releaseSidebarWidth(300, { columnAt: 306 }), 304);
  assert.equal(releaseSidebarWidth(313, { columnAt: 306 }), 304);
  assert.equal(releaseSidebarWidth(316, { columnAt: 306 }), 316);
  // While dragging, held at the column's width itself.
  assert.equal(dragSidebarWidth(301, { columnAt: 306.5 }), 306);
  assert.equal(dragSidebarWidth(290, { columnAt: 306.5 }), 290);
});

test("keys: arrows 16 px, with Shift 48, Home to the default", () => {
  assert.equal(keySidebarWidth(224, "ArrowRight", false), 240);
  assert.equal(keySidebarWidth(224, "ArrowLeft", true), 180);
  assert.equal(keySidebarWidth(390, "ArrowRight", true, 400), 400);
  assert.equal(keySidebarWidth(300, "Home", false), SIDEBAR_WIDTH);
  assert.equal(keySidebarWidth(300, "Enter", false), null);
});

test("the reading column starts to shrink once the blank margin beside it is used", () => {
  // 900 px of room, a 760 px column: 140 px more sidebar before it shrinks.
  assert.equal(
    columnShrinkWidth({ sidebar: 224, room: 900, column: 760, full: 760 }),
    364,
  );
  // Already narrower than its full width: it shrank 40 px ago.
  assert.equal(
    columnShrinkWidth({ sidebar: 224, room: 720, column: 720, full: 760 }),
    184,
  );
  assert.equal(columnShrinkWidth({ sidebar: 224, room: 0, column: 0 }), null);
});
