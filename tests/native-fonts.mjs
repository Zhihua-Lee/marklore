// Reading fonts downloaded on request, end to end against a local feed: the
// app (FOLIO_FONTS_FEED) downloads from a server on 127.0.0.1 that serves a
// copy of the fonts release (FOLIO_FONTS_RELEASE: a folder with fonts.json
// and the font files; the suite is skipped without one). Never GitHub.
// Covers: the font lists (Marklore's faces with size and state, installed
// families by class), download with progress, verification, the note
// switching to the downloaded face, cancel, a bad hash refused, the serif
// pairings' pinned Chinese faces, Literata, the code font, export embedding
// a subset, removal, and offline.
import { launchApp } from "./launch-app.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const release = process.env.FOLIO_FONTS_RELEASE;
if (!release) {
  console.log("native-fonts: skipped (FOLIO_FONTS_RELEASE is not set)");
  process.exit(0);
}
const scratchRoot = process.env.FOLIO_TEST_SCRATCH || os.tmpdir();
await fs.mkdir(scratchRoot, { recursive: true });
const temp = await fs.mkdtemp(path.join(scratchRoot, "folio-native-fonts-"));
const profile = path.join(temp, "profile");
const cache = path.join(profile, "fonts");
const note = path.join(temp, "fonts.md");
await fs.writeFile(
  note,
  '# Fonts\n\nEnglish reading: a good notebook keeps the details clear.\n\n中文阅读：笔画粗细与英文字母协调，排版清楚。\n\n**粗体中文** and *italic*.\n\n```js\nconst 中文 = "代码 => code";\n```\n',
);

// The feed: the release's files, with switches for a corrupted file, a slow
// one, and a log of what was asked for.
const feed = { corrupt: null, slow: null, requests: [] };
const server = http.createServer(async (req, res) => {
  const name = decodeURIComponent(
    new URL(req.url, "http://x").pathname.slice(1),
  );
  feed.requests.push(name);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    res.statusCode = 404;
    return res.end();
  }
  let body;
  try {
    body = await fs.readFile(path.join(release, name));
  } catch {
    res.statusCode = 404;
    return res.end();
  }
  if (feed.corrupt === name) {
    body = Buffer.from(body);
    body[1000] ^= 0xff;
  }
  res.setHeader("content-length", body.length);
  if (feed.slow !== name) return res.end(body);
  // A trickle, so a download can be watched and canceled.
  let at = 0;
  const step = () => {
    if (res.destroyed) return;
    if (at >= body.length) return res.end();
    res.write(body.subarray(at, (at += 256 * 1024)));
    setTimeout(step, 100);
  };
  step();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const feedUrl = `http://127.0.0.1:${server.address().port}/`;

let instance;
const evidence = {};
try {
  instance = await launchApp({
    ...(process.env.FOLIO_TEST_EXE
      ? { executablePath: process.env.FOLIO_TEST_EXE }
      : {}),
    args: process.env.FOLIO_TEST_EXE ? [note] : [project, note],
    env: {
      ...process.env,
      FOLIO_DATA_DIR: profile,
      FOLIO_FONTS_FEED: feedUrl,
      ELECTRON_RUN_AS_NODE: undefined,
    },
    timeout: 30000,
  });
  const page = await instance.firstWindow();
  await page.locator("#content h1").waitFor();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const fontsOf = async (selector) => {
    await page.evaluate(() => document.fonts.ready);
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    assert.ok(nodeId, selector);
    return (await cdp.send("CSS.getPlatformFontsForNode", { nodeId })).fonts;
  };
  const uses = async (selector, pattern) =>
    (await fontsOf(selector)).some(
      (f) => pattern.test(f.familyName) && f.isCustomFont,
    );
  const choose = (id, value) =>
    page.evaluate(
      ([id, value]) => {
        const select = document.getElementById(id);
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      },
      [id, value],
    );
  const pack = (id) =>
    page.evaluate((id) => {
      const item = document.querySelector(`#font-packs li[data-pack="${id}"]`);
      return (
        item && {
          state: item.dataset.state,
          text: item.querySelector(".font-pack-state").textContent,
          button: item.querySelector("button").textContent,
        }
      );
    }, id);
  const waitPack = async (id, state, timeout = 60000) => {
    const deadline = Date.now() + timeout;
    const seen = new Set();
    for (;;) {
      const now = await pack(id);
      seen.add(now?.text);
      if (now?.state === state) return { ...now, seen: [...seen] };
      if (Date.now() > deadline)
        throw Error(`${id} never ${state}: ${JSON.stringify(now)}`);
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  const packButton = (id) =>
    page.evaluate(
      (id) =>
        document
          .querySelector(`#font-packs li[data-pack="${id}"] button`)
          .click(),
      id,
    );
  const cached = async () => (await fs.readdir(cache).catch(() => [])).sort();

  // Settings → Reading: every downloadable face listed, none on disk.
  await page.evaluate(() => document.getElementById("weight").click());
  await page
    .locator('.settings-nav button[data-section="settings-reading"]')
    .click();
  await page.locator("#font-packs-group summary").click();
  await page.locator("#font-packs li").first().waitFor();
  const initial = await page.evaluate(() =>
    [...document.querySelectorAll("#font-packs li")].map((li) => [
      li.dataset.pack,
      li.dataset.state,
      li.querySelector(".font-pack-state").textContent,
    ]),
  );
  assert.equal(initial.length, 5);
  assert.ok(initial.every(([, state]) => state === "absent"));
  evidence.initial = initial;
  // Installed families grouped by class under Marklore's faces.
  await page.waitForFunction(
    () => document.querySelectorAll("#typeface optgroup").length > 2,
    null,
    { timeout: 60000 },
  );
  const lists = await page.evaluate(() =>
    [...document.querySelectorAll("#typeface optgroup")].map((g) => [
      g.label,
      g.children.length,
      [...g.children].slice(0, 3).map((o) => o.textContent),
    ]),
  );
  evidence.readingList = lists;
  assert.equal(lists[0][0], "Marklore 字体");
  assert.ok(lists[0][2][0].includes("下载 ("), "size shown before download");
  if (process.platform === "win32")
    assert.ok(
      lists.some(([label, , names]) => label === "宋体" && names.length),
      "installed Song faces are listed under 宋体",
    );
  // Before any download the Chinese text uses a system face.
  assert.equal(await uses("#content p:nth-of-type(2)", /Noto Serif SC/), false);

  // Choosing 霞鹜文楷 downloads it with progress; the note switches when
  // the file is checked.
  feed.slow = "LXGWWenKaiScreen-Regular.ttf";
  await choose("typeface", "kai");
  const progress = await waitPack("lxgw-wenkai-screen", "ready", 120000);
  evidence.kaiProgress = progress.seen;
  assert.ok(
    progress.seen.some((text) => /^下载中 \d+%$/.test(text || "")),
    "progress shown: " + progress.seen.join(" | "),
  );
  assert.ok(await uses("#content p:nth-of-type(2)", /LXGW WenKai/));
  assert.deepEqual(await cached(), [
    "LXGWWenKaiScreen-Regular.ttf",
    "verified.json",
  ]);

  // Cancel: a canceled download leaves nothing behind.
  feed.slow = "NotoSansSC-VF.ttf";
  await packButton("noto-sans-sc");
  await waitPack("noto-sans-sc", "downloading");
  await page.waitForFunction(() =>
    /下载中 [1-9]/.test(
      document.querySelector('#font-packs li[data-pack="noto-sans-sc"]')
        .textContent,
    ),
  );
  await packButton("noto-sans-sc");
  await waitPack("noto-sans-sc", "absent");
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await cached(), [
    "LXGWWenKaiScreen-Regular.ttf",
    "verified.json",
  ]);
  feed.slow = null;

  // A file that does not match the manifest's hash is refused and deleted.
  feed.corrupt = "MapleMonoCN-Regular.ttf";
  await choose("code-font", "maple");
  const refused = await waitPack("maple-mono-cn", "failed");
  evidence.badHash = refused.text;
  assert.match(refused.text, /校验不符/);
  assert.ok(!(await cached()).some((name) => /Maple/.test(name)));
  assert.equal(await uses("#content pre code", /Maple Mono/), false);
  feed.corrupt = null;
  await packButton("maple-mono-cn");
  await waitPack("maple-mono-cn", "ready", 120000);
  assert.ok(await uses("#content pre code", /Maple Mono/));

  // The serif pairing: Noto Serif SC's faces pinned per weight.
  await choose("typeface", "serif");
  await waitPack("noto-serif-sc", "ready", 120000);
  assert.ok(await uses("#content p:nth-of-type(2)", /Noto Serif SC/));
  assert.ok(await uses("#content p:nth-of-type(1)", /Source Serif 4/));
  const pinned = await page.evaluate(
    () => document.getElementById("serif-faces").textContent,
  );
  assert.match(pinned, /font-variation-settings: "wght" \d+/);
  assert.match(pinned, /user-fonts\/NotoSerifSC-VF\.ttf/);
  // The second pairing: Literata with the same Chinese.
  await choose("typeface", "serif-literata");
  await waitPack("literata", "ready", 60000);
  assert.ok(await uses("#content p:nth-of-type(1)", /Literata/));
  assert.ok(await uses("#content p:nth-of-type(2)", /Noto Serif SC/));
  evidence.literata = await fontsOf("#content p:nth-of-type(1)");

  // Export embeds the downloaded faces the note uses, as subsets.
  await page.evaluate(() => document.getElementById("appearance").close());
  const htmlPath = path.join(temp, "fonts.html");
  await instance.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, htmlPath);
  await instance.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send(
      "folio:command",
      "exportHTML",
    ),
  );
  for (let i = 0; i < 300; i++) {
    if (
      await fs.stat(htmlPath).then(
        (s) => s.size > 0,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const html = await fs.readFile(htmlPath, "utf8");
  const embedded = [
    ...html.matchAll(/data:font\/ttf;base64,([A-Za-z0-9+/=]+)/g),
  ];
  evidence.exportTtfFaces = embedded.length;
  evidence.exportBytes = html.length;
  assert.ok(embedded.length >= 2, "Literata and Noto Serif SC embedded");
  assert.ok(
    Math.max(...embedded.map((m) => (m[1].length * 3) / 4)) < 3 * 1024 * 1024,
    "embedded faces are subsets",
  );
  assert.doesNotMatch(html, /user-fonts\//);
  // The export's own page draws the note in the embedded faces.
  const exported = await instance.evaluate(async ({ BrowserWindow }, file) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true },
    });
    await win.loadFile(file);
    const result = await win.webContents.executeJavaScript(
      `document.fonts.ready.then(() => [...document.fonts].filter(f => f.status === "loaded").map(f => f.family))`,
    );
    win.destroy();
    return result;
  }, htmlPath);
  evidence.exportLoaded = exported;
  assert.ok(exported.some((f) => /Marklore Serif SC/.test(f)));
  assert.ok(exported.some((f) => /Marklore Literata/.test(f)));

  // Removing a face frees its files; the note falls back to system faces.
  await page.evaluate(() => document.getElementById("weight").click());
  await choose("typeface", "kai");
  await packButton("lxgw-wenkai-screen");
  await waitPack("lxgw-wenkai-screen", "absent");
  assert.ok(!(await cached()).some((name) => /LXGW/.test(name)));
  assert.equal(await uses("#content p:nth-of-type(2)", /LXGW WenKai/), false);
  evidence.afterRemove = await fontsOf("#content p:nth-of-type(2)");

  // Offline: the list says so and the system faces stay in use.
  await new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(resolve);
  });
  await choose("typeface", "balanced");
  const offline = await waitPack("noto-sans-sc", "failed");
  const packsNote = await page.locator("#font-packs-note").textContent();
  evidence.offline = { pack: offline.text, note: packsNote };
  assert.match(packsNote, /离线/);
  assert.match(await page.locator("#typeface-state").textContent(), /无法连接/);
  assert.ok(!(await cached()).some((name) => /NotoSans/.test(name)));

  evidence.cached = await cached();
  evidence.requests = [...new Set(feed.requests)];
  assert.ok(evidence.requests.every((name) => !/github/i.test(name)));
  await cdp.detach();
  const artifacts = path.join(project, ".local");
  await fs.mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: path.join(artifacts, "native-fonts.png") });
  await fs.writeFile(
    path.join(artifacts, "native-fonts-evidence.json"),
    JSON.stringify(evidence, null, 2),
  );
  console.log("native-fonts evidence:", JSON.stringify(evidence));
  console.log("native-fonts: passed");
} finally {
  await instance?.close().catch(() => {});
  server.close();
  await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
}
