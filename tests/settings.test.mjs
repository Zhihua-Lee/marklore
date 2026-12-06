import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DURABLE_SETTINGS,
  defaultSettings,
  normalizeSettings,
} from "../src/settings.js";
import {
  DESKTOP_PREFERENCES,
  normalizeDesktopPreferences,
} from "../desktop/settings-schema.mjs";

test("defaults are fresh objects so tab groups are never shared", () => {
  const first = defaultSettings(),
    second = defaultSettings();
  assert.notEqual(first, second);
  assert.notEqual(first.tabGroups, second.tabGroups);
  first.tabGroups.push({ id: "g" });
  assert.deepEqual(defaultSettings().tabGroups, []);
});

test("empty or missing settings normalize to the defaults", () => {
  const expected = { ...defaultSettings(), typographyVersion: 1 };
  assert.equal(defaultSettings().typeface, "yahei");
  assert.deepEqual(normalizeSettings(), expected);
  assert.deepEqual(normalizeSettings({}), expected);
  assert.equal(normalizeSettings().typeface, "yahei");
  assert.equal(normalizeSettings({ typeface: "serif" }).typeface, "serif");
  assert.equal(normalizeSettings({ typeface: "system" }).typeface, "yahei");
});

test("normalizing returns a new object and keeps the input untouched", () => {
  const saved = { zoom: 999, theme: "sepia" };
  const result = normalizeSettings(saved);
  assert.notEqual(result, saved);
  assert.deepEqual(saved, { zoom: 999, theme: "sepia" });
});

test("numeric settings are clamped and fall back when invalid", () => {
  for (const [key, min, max, fallback] of [
    ["zoom", 50, 200, 100],
    ["previewZoom", 50, 200, 100],
    ["navigationSize", 10, 14, 12],
    ["tabSize", 10, 13, 11],
  ]) {
    assert.equal(normalizeSettings({ [key]: min - 1 })[key], min, key);
    assert.equal(normalizeSettings({ [key]: max + 1 })[key], max, key);
    assert.equal(normalizeSettings({ [key]: String(min + 1) })[key], min + 1);
    for (const invalid of ["abc", null, 0, NaN, undefined])
      assert.equal(normalizeSettings({ [key]: invalid })[key], fallback, key);
  }
});

test("enumerated settings reject unknown values", () => {
  const result = normalizeSettings({
    typeface: "comic",
    tableStyle: "zebra",
    tableWidth: "wide",
    navigationScope: "window",
    librarySide: "top",
    outlineSide: "bottom",
    theme: "sepia",
    weight: 700,
    wide: "true",
    showHistoryButtons: 1,
    smoothScroll: "fast",
    linkPreview: "always",
    language: "fr",
    tabGroups: "none",
  });
  assert.equal(result.typeface, "yahei");
  assert.equal(result.tableStyle, "soft");
  assert.equal(result.tableWidth, "auto");
  assert.equal(result.navigationScope, "all");
  assert.equal(result.librarySide, "left");
  assert.equal(result.outlineSide, "right");
  assert.equal(result.theme, "light");
  assert.equal(result.readingStyle, "standard");
  assert.equal(result.columnWidth, "fixed");
  assert.equal(result.weight, "auto");
  assert.equal(normalizeSettings({ weight: 600 }).weight, 550);
  assert.equal(normalizeSettings({ weight: "600" }).weight, 550);
  assert.equal(normalizeSettings({ weight: "invalid" }).weight, "auto");
  for (const w of [300, 350, 400, 450, 500, 550])
    assert.equal(normalizeSettings({ weight: w }).weight, w);
  for (const style of ["relaxed", "standard", "compact"])
    assert.equal(
      normalizeSettings({ readingStyle: style }).readingStyle,
      style,
    );
  assert.equal(
    normalizeSettings({ readingStyle: "bad" }).readingStyle,
    "standard",
  );
  assert.equal(
    normalizeSettings({ columnWidth: "window" }).columnWidth,
    "window",
  );
  assert.equal(
    normalizeSettings({ columnWidth: "measure" }).columnWidth,
    "measure",
  );
  assert.equal(
    normalizeSettings({ columnWidth: "fixed" }).columnWidth,
    "fixed",
  );
  assert.equal(normalizeSettings({ columnWidth: "bad" }).columnWidth, "fixed");
  assert.equal(result.wide, false);
  assert.equal(result.showHistoryButtons, false);
  assert.equal(result.smoothScroll, "all");
  assert.equal(result.linkPreview, "hover");
  assert.equal(result.language, "auto");
  assert.deepEqual(result.tabGroups, []);
});

test("valid stored choices survive normalization", () => {
  const groups = [{ id: "g1", name: "Work" }];
  const result = normalizeSettings({
    typeface: "book",
    tableStyle: "grid",
    tableWidth: "full",
    navigationScope: "current",
    librarySide: "right",
    outlineSide: "left",
    theme: "dark",
    weight: "500",
    wide: true,
    showHistoryButtons: true,
    smoothScroll: "all",
    linkPreview: "ctrl",
    language: "en",
    tabGroups: groups,
    sidebar: false,
    split: 40,
  });
  assert.equal(result.typeface, "book");
  assert.equal(result.tableStyle, "grid");
  assert.equal(result.tableWidth, "full");
  assert.equal(result.navigationScope, "current");
  assert.equal(result.librarySide, "right");
  assert.equal(result.outlineSide, "left");
  assert.equal(result.theme, "dark");
  assert.equal(result.weight, 500);
  assert.equal(result.wide, true);
  assert.equal(result.showHistoryButtons, true);
  assert.equal(result.smoothScroll, "all");
  assert.equal(result.linkPreview, "ctrl");
  assert.equal(normalizeSettings({ linkPreview: "off" }).linkPreview, "off");
  assert.equal(normalizeSettings().linkPreview, "hover");
  assert.equal(result.language, "en");
  assert.equal(result.tabGroups, groups);
  assert.equal(result.sidebar, false);
  assert.equal(result.split, 40);
});

test("legacy balanced typeface migrates once to the serif pairing", () => {
  assert.equal(normalizeSettings({ typeface: "balanced" }).typeface, "serif");
  // A choice stored after the typography migration is an explicit preference.
  const current = normalizeSettings({
    typeface: "balanced",
    typographyVersion: 1,
  });
  assert.equal(current.typeface, "balanced");
  assert.equal(current.typographyVersion, 1);
  assert.equal(normalizeSettings({ typeface: "yahei" }).typeface, "yahei");
  assert.equal(normalizeSettings({ typeface: "classic" }).typeface, "classic");
});

test("the unreleased touchpad smoothing choice keeps scrolling smooth", () => {
  const result = normalizeSettings({ touchpadScroll: "smooth" });
  assert.equal(result.smoothScroll, "all");
  // As app.js boots: stored values merged over the current defaults, which
  // smooth every scroll already (touchpad included).
  const merged = normalizeSettings({
    ...normalizeSettings(),
    touchpadScroll: "smooth",
  });
  assert.equal(merged.smoothScroll, "all");
  assert.equal("touchpadScroll" in result, false);
});

test("the former Literata default becomes the serif pairing", () => {
  assert.equal(normalizeSettings({ typeface: "literata" }).typeface, "serif");
  assert.equal(
    normalizeSettings({ typeface: "literata", typographyVersion: 1 }).typeface,
    "serif",
  );
});

test("every stored setting key round-trips and maps to one of the 6 settings pages", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const appearanceSrc = fs.readFileSync(
    path.join(root, "src/appearance.js"),
    "utf8",
  );
  const fontSrc = fs.readFileSync(
    path.join(root, "src/font-settings.js"),
    "utf8",
  );
  const aiSrc = fs.readFileSync(path.join(root, "src/ai-settings.js"), "utf8");
  const desktopSrc = fs.readFileSync(
    path.join(root, "src/desktop-settings.js"),
    "utf8",
  );

  // Non-default valid values for every DURABLE_SETTINGS key + an unknown future key.
  const custom = {
    zoom: 120,
    previewZoom: 90,
    theme: "dark",
    sidebar: false,
    split: 62,
    weight: 500,
    navigationSize: 13,
    tabSize: 12,
    typeface: "system",
    readingCjk: "SimSun",
    readingLatin: "Georgia",
    uiFont: "system",
    uiFamily: "Segoe UI",
    codeFont: "system",
    codeFamily: "Consolas",
    readingStyle: "compact",
    columnWidth: "measure",
    wide: true,
    tableStyle: "grid",
    tableWidth: "full",
    tabGroups: [{ id: "g1", name: "Group", collapsed: true }],
    navigationScope: "current",
    showHistoryButtons: true,
    showBreadcrumb: false,
    smoothScroll: "touchpad",
    linkPreview: "ctrl",
    indexExcerpt: "hover",
    sidebarWidth: 280,
    readingFormat: true,
    editSplit: true,
    richEdit: false,
    typeMarkdown: false,
    newNoteProperties: true,
    propertyTemplate: "title: {title}\ntags: [work]",
    stampModified: true,
    cjkEmphasis: true,
    groupCounts: true,
    exportToc: false,
    outlineAnchors: "all",
    language: "en",
    outline: false,
    librarySide: "right",
    outlineSide: "left",
    searchExclude: ["D:/Notes/out"],
    aiLibraries: ["D:/Notes"],
    typographyVersion: 1,
    futureSetting: "kept",
  };
  const normalized = normalizeSettings(custom);
  for (const key of DURABLE_SETTINGS) {
    assert.ok(key in custom, `test fixture covers ${key}`);
    assert.deepEqual(normalized[key], custom[key], `${key} round-trips`);
  }
  assert.equal(normalized.futureSetting, "kept");
  assert.deepEqual(
    normalizeDesktopPreferences({
      closeToTray: true,
      otherFormats: true,
      checkUpdates: true,
    }),
    { closeToTray: true, otherFormats: true, checkUpdates: true },
  );

  // Verify exact 6-page order and that every settings-dialog stored key lives in a page.
  const pageIds = [
    ...appearanceSrc.matchAll(/\["(settings-[^"]+)",\s*t\(/g),
  ].map((m) => m[1]);
  assert.deepEqual(pageIds, [
    "settings-appearance",
    "settings-reading",
    "settings-editing",
    "settings-navigation",
    "settings-ai",
    "settings-system",
  ]);
  const fullMarkup = [appearanceSrc, fontSrc, aiSrc, desktopSrc].join("\n");
  const controlForKey = {
    theme: "color-theme",
    language: "interface-language",
    uiFont: "ui-font",
    sidebar: "library-placement",
    librarySide: "library-placement",
    outline: "outline-placement",
    outlineSide: "outline-placement",
    navigationSize: "navigation-size",
    tabSize: "tab-size",
    groupCounts: "group-counts",
    textRendering: "text-rendering",
    typeface: "typeface",
    zoom: "zoom-reset",
    weight: "text-weight",
    readingStyle: "reading-style",
    columnWidth: "column-width",
    codeFont: "code-font",
    tableStyle: "table-style",
    tableWidth: "table-width",
    readingFormat: "reading-format",
    linkPreview: "link-preview-mode",
    smoothScroll: "smooth-scroll",
    exportToc: "export-toc",
    cjkEmphasis: "cjk-emphasis",
    richEdit: "rich-edit",
    typeMarkdown: "literal-typing",
    editSplit: "edit-split",
    newNoteProperties: "new-note-properties",
    propertyTemplate: "property-template",
    stampModified: "stamp-modified",
    searchExclude: "excluded-folders",
    indexExcerpt: "index-excerpt",
    outlineAnchors: "outline-anchors",
    showBreadcrumb: "show-breadcrumb",
    navigationScope: "navigation-scope",
    showHistoryButtons: "history-buttons",
    aiLibraries: "ai-libraries",
    closeToTray: "close-to-tray",
    otherFormats: "other-formats",
    checkUpdates: "check-updates",
  };
  const nonDialogKeys = new Set([
    "previewZoom", // link-preview zoom control
    "split", // drag separator between editor and preview
    "wide", // toolbar wide-column toggle
    "tabGroups", // tab bar state
    "sidebarWidth", // draggable sidebar edge
    "typographyVersion", // migration marker
    "readingCjk", // system family stored by #typeface
    "readingLatin", // Latin family stored by #typeface
    "uiFamily", // system family stored by #ui-font
    "codeFamily", // system family stored by #code-font
  ]);
  for (const key of [
    ...DURABLE_SETTINGS,
    ...DESKTOP_PREFERENCES,
    "textRendering",
  ]) {
    if (nonDialogKeys.has(key)) continue;
    const id = controlForKey[key];
    assert.ok(id, `stored key ${key} has a control mapping`);
    assert.ok(
      fullMarkup.includes(`id="${id}"`) || fullMarkup.includes(`"${id}"`),
      `control #${id} for ${key} exists in settings markup`,
    );
  }
});
