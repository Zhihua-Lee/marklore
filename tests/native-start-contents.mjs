// The start page with a library open lists its contents: each library folder
// one row, its index's pages in the index's order (a page nested under a
// page, a page the index misses under "not in the index"), a subfolder read
// only when opened, and a click on a page opening it. A folder without an
// index lists its notes. FOLIO_SHOTS=<dir> saves light and dark screenshots.
import { launchApp } from "./launch-app.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const temp = await fs.realpath(
  await fs.mkdtemp(path.join(os.tmpdir(), "marklore-start-contents-")),
);
const course = path.join(temp, "Course"),
  scratch = path.join(temp, "Scratch"),
  profile = path.join(temp, "profile");
await fs.mkdir(path.join(course, "Part 2"), { recursive: true });
await fs.mkdir(scratch, { recursive: true });
await fs.mkdir(profile);
const files = {
  [path.join(course, "_目录.md")]: [
    "# Analysis",
    "",
    "- [Real numbers](Real%20numbers.md)",
    "  - [Completeness](Completeness.md)",
    "- [Sequences](Sequences.md)",
    "- [Part 2](Part%202/_目录.md)",
    "",
  ].join("\n"),
  [path.join(course, "Real numbers.md")]: "# Real numbers\n\nText.\n",
  [path.join(course, "Completeness.md")]: "# Completeness\n\nText.\n",
  [path.join(course, "Sequences.md")]: "# Sequences\n\nText.\n",
  [path.join(course, "Extra.md")]: "# Extra\n\nNot listed.\n",
  [path.join(course, "Part 2", "_目录.md")]:
    "# Part 2\n\n- [Series](Series.md)\n",
  [path.join(course, "Part 2", "Series.md")]: "# Series\n\nText.\n",
  [path.join(scratch, "Ideas.md")]: "# Ideas\n\nText.\n",
  [path.join(scratch, "Todo.md")]: "# Todo\n\nText.\n",
};
for (const [file, text] of Object.entries(files))
  await fs.writeFile(file, text);

const shots = process.env.FOLIO_SHOTS;
const exe = process.env.FOLIO_TEST_EXE;
for (const theme of shots ? ["dark", "light"] : ["light"]) {
  await fs.writeFile(
    path.join(profile, "session.json"),
    JSON.stringify({
      roots: [course, scratch],
      settings: { sidebar: true, theme },
    }),
  );
  const instance = await launchApp({
    ...(exe ? { executablePath: exe } : {}),
    args: exe ? [] : [project],
    env: { ...process.env, FOLIO_DATA_DIR: profile },
    timeout: 30000,
  });
  try {
    const page = await instance.firstWindow();
    await page.setViewportSize?.({ width: 1100, height: 760 });
    const home = page.locator("#home");
    await home.waitFor();
    const contents = page.locator(".start-contents");
    await contents.waitFor();
    const row = (title) =>
      contents
        .locator(".ix-item")
        .filter({
          has: page.locator(":scope > .ix-row > .ix-title", {
            hasText: new RegExp(`^${title}$`),
          }),
        })
        .first();
    // The folders, the first titled by its index's heading.
    await row("Analysis").waitFor();
    await row("Scratch").waitFor();
    assert.equal(
      await contents.locator(".start-ix > .ix-item").count(),
      2,
      "one row per library folder",
    );
    // The index's order, its nesting, then the page it leaves out.
    await row("Real numbers").waitFor();
    const titles = await row("Analysis")
      .locator(":scope > .ix-children > .ix-item > .ix-row > .ix-title")
      .allTextContents();
    assert.deepEqual(titles, [
      "Real numbers",
      "Sequences",
      "Part 2",
      "未列入目录",
    ]);
    // Second level closed: nested page and subfolder not built yet.
    assert.equal(await row("Completeness").count(), 0);
    assert.equal(await row("Series").count(), 0);
    // A folder without an index lists its notes.
    await row("Ideas").waitFor();
    await row("Todo").waitFor();
    if (shots)
      await page.screenshot({ path: path.join(shots, `start-${theme}.png`) });

    if (theme === "light") {
      // A subfolder is read when opened.
      await row("Part 2").locator(":scope > .ix-row > .ix-twisty").click();
      await row("Series").waitFor();
      await row("Real numbers")
        .locator(":scope > .ix-row > .ix-twisty")
        .click();
      await row("Completeness").waitFor();
      if (shots)
        await page.screenshot({ path: path.join(shots, "start-open.png") });
      // A click on a page opens it.
      await row("Series").locator(":scope > .ix-row > .ix-title").click();
      await home.waitFor({ state: "hidden" });
      await page
        .locator("#content h1", { hasText: "Series" })
        .waitFor({ timeout: 10000 });
    }
  } finally {
    await instance.close();
  }
}
await fs.rm(temp, { recursive: true, force: true });
console.log("start contents: ok");
