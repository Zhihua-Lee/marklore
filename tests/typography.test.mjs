import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WEIGHT_STEPS,
  readingWeight,
  bodyFontWeight,
  emphasisWeight,
  fluidFactor,
  noteSize,
  serifWeights,
  subsetFontCss,
} from "../src/typography.js";

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

test("automatic reading weight adapts to DPR and theme, supports 300-550, and migrates 600 -> 550", () => {
  assert.deepEqual(WEIGHT_STEPS, [300, 350, 400, 450, 500, 550]);
  assert.equal(readingWeight({ weight: "auto", dpr: 1, theme: "light" }), 450);
  assert.equal(
    readingWeight({ weight: "auto", dpr: 1.25, theme: "light" }),
    450,
  );
  assert.equal(
    readingWeight({ weight: "auto", dpr: 1.5, theme: "light" }),
    400,
  );
  assert.equal(readingWeight({ weight: "auto", dpr: 2, theme: "light" }), 400);
  assert.equal(readingWeight({ weight: "auto", dpr: 1, theme: "dark" }), 400);
  assert.equal(readingWeight({ weight: "auto", dpr: 2, theme: "dark" }), 400);
  assert.equal(
    readingWeight({ weight: "auto", dpr: 1, theme: "light", autoRule: "v064" }),
    400,
  );
  for (const weight of [300, 350, 400, 450, 500, 550]) {
    assert.equal(readingWeight({ weight, dpr: 1, theme: "light" }), weight);
    assert.equal(readingWeight({ weight, dpr: 2, theme: "dark" }), weight);
    assert.ok(emphasisWeight(weight) - weight >= 150);
    assert.ok(emphasisWeight(weight) <= 800);
  }
  assert.equal(bodyFontWeight(300), 400);
  assert.equal(bodyFontWeight(400), 400);
  assert.equal(bodyFontWeight(450), 400);
  assert.equal(bodyFontWeight(500), 500);
  assert.equal(bodyFontWeight(550), 500);
  assert.equal(readingWeight({ weight: 600, dpr: 1, theme: "light" }), 550);
  assert.equal(
    readingWeight({ weight: "unknown", dpr: 1, theme: "light" }),
    450,
  );
});

test("subsetFontCss keeps only @font-face subsets matching characters in the note", () => {
  const notoCss = fs.readFileSync(
    path.join(
      project,
      "node_modules/@fontsource-variable/noto-sans-sc/wght.css",
    ),
    "utf8",
  );
  const allFaces = (notoCss.match(/@font-face\s*\{/g) || []).length;
  assert.ok(allFaces > 80);
  const smallCss = subsetFontCss(notoCss, "测试排版\nHello 123");
  const keptFaces = (smallCss.match(/@font-face\s*\{/g) || []).length;
  assert.ok(keptFaces >= 1 && keptFaces < 10);
  assert.equal(subsetFontCss(notoCss, ""), "");
});

test("fluid note size scales smoothly between 1366px and 1920px viewports", () => {
  assert.equal(fluidFactor(1024), 1);
  assert.equal(fluidFactor(1366), 1);
  assert.ok(Math.abs(fluidFactor(1643) - 1.045) < 1e-6);
  assert.ok(Math.abs(fluidFactor(1920) - 1.09) < 1e-6);
  assert.ok(Math.abs(fluidFactor(2560) - 1.09) < 1e-6);
  assert.equal(
    noteSize({ typeface: "serif", zoom: 100, viewportWidth: 1366 }),
    16,
  );
  assert.ok(
    Math.abs(
      noteSize({ typeface: "serif", zoom: 100, viewportWidth: 1920 }) - 17.44,
    ) < 1e-6,
  );
  assert.equal(
    noteSize({ typeface: "balanced", zoom: 100, viewportWidth: 1366 }),
    18,
  );
  assert.ok(
    Math.abs(
      noteSize({ typeface: "classic", zoom: 125, viewportWidth: 1366 }) - 22.5,
    ) < 1e-6,
  );
});

test("serif Auto uses D weights across every display scale; sans and chosen steps stay unchanged", () => {
  for (const [dpr, theme, base, serif] of [
    [1, "light", 450, 400],
    [1.25, "light", 450, 400],
    [1.5, "light", 400, 400],
    [1.75, "light", 400, 400],
    [2, "light", 400, 400],
    [3.5, "light", 400, 400],
    [1, "dark", 400, 350],
    [1.5, "dark", 400, 350],
    [1.75, "dark", 400, 350],
    [2, "dark", 400, 350],
    [3.5, "dark", 400, 350],
  ]) {
    assert.equal(
      readingWeight({ weight: "auto", dpr, theme, typeface: "serif" }),
      serif,
    );
    assert.equal(
      readingWeight({ weight: "auto", dpr, theme, typeface: "balanced" }),
      base,
    );
  }
  assert.equal(readingWeight({ weight: 400, dpr: 2, typeface: "serif" }), 400);
});

test("serif strong text and headings take Auto D weights or explicit Latin/Chinese offsets", () => {
  assert.deepEqual(serifWeights(500), {
    body: { weight: 500, cjk: 600 },
    strong: { weight: 650, cjk: 825 },
    heading: { weight: 625, cjk: 800 },
  });
  assert.deepEqual(serifWeights(350).strong, { weight: 500, cjk: 675 });
  assert.equal(serifWeights(700).strong.cjk, 900);
  assert.deepEqual(serifWeights(400, { weight: "auto", theme: "light" }), {
    body: { weight: 400, cjk: 500 },
    strong: { weight: 750, cjk: 900 },
    heading: { weight: 725, cjk: 875 },
  });
  assert.deepEqual(serifWeights(350, { weight: "auto", theme: "dark" }), {
    body: { weight: 350, cjk: 450 },
    strong: { weight: 750, cjk: 900 },
    heading: { weight: 725, cjk: 875 },
  });
  assert.deepEqual(serifWeights(450, { weight: 450, theme: "dark" }), {
    body: { weight: 450, cjk: 550 },
    strong: { weight: 600, cjk: 775 },
    heading: { weight: 575, cjk: 750 },
  });
  assert.deepEqual(
    serifWeights(400, { weight: "auto", theme: "light", autoRule: "v064" }),
    {
      body: { weight: 400, cjk: 500 },
      strong: { weight: 550, cjk: 725 },
      heading: { weight: 525, cjk: 700 },
    },
  );
});

test("serif body, strong and heading weights by page and scale", () => {
  const weights = (weight, dpr, theme) => {
    const body = readingWeight({ weight, dpr, theme, typeface: "serif" });
    const w = serifWeights(body, { weight, theme });
    return {
      latin: [w.body.weight, w.strong.weight, w.heading.weight],
      cjk: [w.body.cjk, w.strong.cjk, w.heading.cjk],
    };
  };
  for (const [weight, dpr, theme, expectedLatin, expectedCjk] of [
    ["auto", 1, "light", [400, 750, 725], [500, 900, 875]],
    ["auto", 1.5, "light", [400, 750, 725], [500, 900, 875]],
    ["auto", 1.75, "light", [400, 750, 725], [500, 900, 875]],
    ["auto", 2, "light", [400, 750, 725], [500, 900, 875]],
    ["auto", 3.5, "light", [400, 750, 725], [500, 900, 875]],
    ["auto", 1, "dark", [350, 750, 725], [450, 900, 875]],
    ["auto", 1.5, "dark", [350, 750, 725], [450, 900, 875]],
    ["auto", 1.75, "dark", [350, 750, 725], [450, 900, 875]],
    ["auto", 2, "dark", [350, 750, 725], [450, 900, 875]],
    ["auto", 3.5, "dark", [350, 750, 725], [450, 900, 875]],
    [450, 2, "dark", [450, 600, 575], [550, 775, 750]],
    [300, 3.5, "light", [300, 450, 425], [400, 625, 600]],
  ]) {
    const got = weights(weight, dpr, theme);
    assert.deepEqual(got.latin, expectedLatin);
    assert.deepEqual(got.cjk, expectedCjk);
  }
});
