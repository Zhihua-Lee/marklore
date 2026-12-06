import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  shell,
  Menu,
  session,
  Tray,
  nativeImage,
  clipboard,
  screen,
} from "electron";
import fs from "node:fs/promises";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FileStore, within, realPath } from "./files.mjs";
import { normalizeExcluded, excludedBy } from "./excluded.mjs";
import { createExporter } from "./export.mjs";
import { createIntegration } from "./integration.mjs";
import { createUpdater, distrusted } from "./updater.mjs";
import { profileFolder } from "./profile-folder.mjs";
import { createLibraryWatch } from "./library-watch.mjs";
import { createIndex, indexKind } from "./native-index.mjs";
import { createLinkOpener } from "./links.mjs";
import { createRecentFiles } from "./recent.mjs";
import { defaultSavePath } from "./save-path.mjs";
import { createNoteMoves } from "./note-moves.mjs";
import { createNoteRepair } from "./note-repair.mjs";
import { createRenameMemory } from "./rename-memory.mjs";
import { isIndexName, applyIndexOp } from "./folder-index.mjs";
import { unifyKey } from "./note-names.mjs";
import { skippedName, isEnvironment } from "./scan-rules.mjs";
import {
  portableDir,
  isPortable,
  isInstalled,
  enablePortable,
  disablePortable,
  retireDisabled,
} from "./portable.mjs";
import { t, setLanguage, getLanguage, resolveLanguage } from "./i18n.mjs";
import { createAiStore, AI_FOLDER } from "./ai-store.mjs";
import { createAiBridge } from "./ai-bridge.mjs";
import { fileDensity } from "./image-density-file.mjs";
import { automated, automatedWindow, keepOffScreen } from "./automated.mjs";
import {
  readTextRenderingSync,
  createTextRenderingStore,
} from "./text-rendering.mjs";
import { createFonts } from "./fonts.mjs";
import { FONT_FEED, fontPack } from "./font-catalog.mjs";
import { scanSystemFonts } from "./system-fonts.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)),
  dist = path.resolve(here, "../dist");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "folio",
    // codeCache: V8 keeps compiled bundles between launches instead of reparsing ~1.3 MB.
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      codeCache: true,
    },
  },
  {
    scheme: "folio-asset",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
const profile = process.env.FOLIO_DATA_DIR;
// The user-profile folder: data lives here unless the copy is portable.
// FOLIO_PROFILE_DIR stands in for it in tests (unlike FOLIO_DATA_DIR, it
// keeps portable detection), so they never touch the real profile.
const stand = process.env.FOLIO_PROFILE_DIR;
// Named explicitly, not derived from the app name, so it survives renames;
// the Folio Notes folder is moved here on first start (profile-folder.mjs).
// An isolated profile (FOLIO_DATA_DIR) must not move the real one either.
const profileData =
  stand && path.isAbsolute(stand)
    ? stand
    : profile && path.isAbsolute(profile)
      ? profile
      : profileFolder(app.getPath("appData"));
if (!profile && app.isPackaged) retireDisabled(process.execPath);
const portable = !profile && app.isPackaged && isPortable(process.execPath);
if (profile && path.isAbsolute(profile)) app.setPath("userData", profile);
else if (!portable) app.setPath("userData", profileData);
else {
  app.setPath("userData", portableDir(process.execPath));
  // Chromium caches stay in the profile (see portable.mjs).
  app.setPath("sessionData", profileData);
}
// Set while moving the data between modes, just before restarting.
let switchingData = false;
const files = new FileStore({
  backups: path.join(app.getPath("userData"), "backups"),
  // Names found in a folder outside the library: search again.
  onNames: () => send("names", null),
});
const integration = createIntegration({
  app,
  shell,
  profile: app.getPath("userData"),
});
// Windows packaged copies update themselves (desktop/updater.mjs); others
// are pointed at the release page. Its own session: the default one refuses
// every web request, which keeps notes offline. Tests keep the downloads in
// their stand-in profile.
const updater = createUpdater({
  version: app.getVersion(),
  executable: process.execPath,
  installed: app.isPackaged && isInstalled(process.execPath),
  available: process.platform === "win32" && app.isPackaged,
  temp: stand || profile ? profileData : app.getPath("temp"),
  fetch: (url, options) =>
    session.fromPartition("marklore-update").fetch(url, options),
  onChange: (state) => send("update", { state }),
});
let updatesStarted = false;
// Reading faces downloaded on request into the data folder's fonts\ (tests:
// under FOLIO_DATA_DIR, from the local feed FOLIO_FONTS_FEED). Their own
// session, like updates: the default one refuses every web request.
const fonts = createFonts({
  dir: path.join(app.getPath("userData"), "fonts"),
  feed: /^https?:\/\//.test(process.env.FOLIO_FONTS_FEED || "")
    ? process.env.FOLIO_FONTS_FEED
    : FONT_FEED,
  fetch: (url, options) =>
    session.fromPartition("marklore-fonts").fetch(url, options),
  onChange: (state) => send("fonts", state),
  messages: (key) =>
    ({
      offline: t("无法连接字体服务器，正文暂用系统字体"),
      mismatch: t("下载的字体校验不符，已删除"),
      server: t("字体服务器没有提供这个文件"),
      size: t("下载的字体大小不符，已删除"),
      unknown: t("未知字体"),
    })[key],
});
async function startUpdates() {
  const result = await updater.settle().catch(() => null);
  if (result) send("update", { result });
  if (integration.checkUpdates)
    setTimeout(
      () =>
        updater.check().then(
          (state) => state.available && send("update", { found: state.latest }),
          () => {},
        ),
      5000,
    );
}
const recent = createRecentFiles({
  file: path.join(app.getPath("userData"), "recent.json"),
  // Tests and isolated profiles (FOLIO_DATA_DIR) never touch the user's real
  // taskbar jump list; neither does an unpackaged development run.
  jumpList:
    process.platform === "win32" && app.isPackaged && !profile
      ? (paths) => {
          if (!app.isReady()) return;
          app.setJumpList(
            paths.length
              ? [
                  {
                    type: "custom",
                    name: t("最近打开"),
                    items: paths.map((p) => ({
                      type: "task",
                      title: path.basename(p),
                      description: p,
                      program: process.execPath,
                      args: `"${p}"`,
                      iconPath: process.execPath,
                      iconIndex: 0,
                    })),
                  },
                ]
              : null,
          );
        }
      : null,
});
let tray,
  desktopWrite = Promise.resolve(),
  pendingDisk = false;
// Automated runs (FOLIO_TEST_INACTIVE) show windows without activating them,
// so tests never take the foreground from whoever is using the computer;
// off screen and out of the taskbar, so they do not cover what is on it.
// Chromium would stop painting a window it finds covered or off screen.
const inactive = automated;
if (inactive)
  app.commandLine.appendSwitch(
    "disable-features",
    "CalculateNativeWinOcclusion",
  );
function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (inactive) return win.showInactive();
  win.show();
  win.focus();
}
function desktopAction(action) {
  desktopWrite = desktopWrite.catch(() => {}).then(action);
  return desktopWrite;
}
function reportDesktopError(error) {
  showWindow();
  dialog.showMessageBox(win, {
    type: "error",
    message: t("系统设置未完成"),
    detail: error.message,
  });
}
// Interface language: the stored choice (Aa → 界面语言) or the system
// locale; FOLIO_LANG pins it (tests). Menus, tray and jump list follow it.
let rebuildLocalized = () => {};
function applyLanguage(choice) {
  const next = resolveLanguage(
    process.env.FOLIO_LANG || choice,
    app.getLocale(),
  );
  if (next === getLanguage()) return;
  setLanguage(next);
  rebuildLocalized();
}
// The preload reads the language synchronously, before the page builds.
ipcMain.on("folio:language", (event) => {
  event.returnValue = getLanguage();
});
function updateTray() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t("打开 Marklore"), click: showWindow },
      { label: t("隐藏到托盘"), click: () => send("command", "hide") },
      { type: "separator" },
      {
        label: t("关闭窗口后留在后台"),
        type: "checkbox",
        checked: integration.closeToTray,
        click: (item) =>
          desktopAction(async () => {
            await integration.setBackground(item.checked);
            updateTray();
            send("desktop-settings", null);
          }).catch(reportDesktopError),
      },
      {
        label: t("开机启动"),
        type: "checkbox",
        enabled: process.platform === "win32" && app.isPackaged,
        checked: integration.login().openAtLogin,
        click: (item) =>
          desktopAction(async () => {
            integration.setStartup(item.checked);
            updateTray();
            send("desktop-settings", null);
          }).catch(reportDesktopError),
      },
      {
        label: t("后台与默认应用设置…"),
        click: () => {
          showWindow();
          send("command", "desktopSettings");
        },
      },
      { type: "separator" },
      {
        label: t("退出 Marklore"),
        click: () => {
          if (allowClose || !ready) app.quit();
          else {
            showWindow();
            send("command", "quit");
          }
        },
      },
    ]),
  );
}
function createTray() {
  // Automated runs make no tray icon unless a test asks for one.
  if (inactive && !process.env.FOLIO_TEST_TRAY) return;
  try {
    tray = new Tray(
      nativeImage.createFromPath(path.join(here, "icons/tray.png")),
    );
    tray.setToolTip("Marklore");
    tray.on("click", showWindow);
    tray.on("double-click", showWindow);
    updateTray();
    // "quit" also follows app.exit (an update or portable restart), which
    // skips will-quit: the icon never outlives the process.
    app.once("quit", destroyTray);
  } catch (error) {
    console.warn("Tray unavailable:", error.message);
    tray = null;
  }
}
function destroyTray() {
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
}
let win,
  ready = false,
  pending = [],
  dirty = false,
  savedSession = {},
  sessionWrite = Promise.resolve(),
  allowClose = false;
const watchers = new Map();
// AI proposals through Marklore's MCP server (desktop/mcp.mjs), which the
// assistant starts as this program in Node mode.
const aiStore = createAiStore(path.join(app.getPath("userData"), AI_FOLDER));
const ai = createAiBridge({
  store: aiStore,
  openFile: (p) => openFile(p),
  pathOf: (id) => files.file(id).path,
  notify: (kind) => send(kind, null),
  executable: process.execPath,
  script: path.join(here, "mcp.mjs"),
});
// Tab id -> last draft received from the renderer (see the "session" handler).
const draftCache = new Map();
const send = (name, data) => {
  if (win && !win.isDestroyed()) win.webContents.send("folio:" + name, data);
};
// The toolbar runs to the window edge instead of under a system title bar;
// the page draws its own compact window controls (see app.js). The frame
// keeps resizing, snapping by drag and double-click maximise.
const ownWindowControls = process.platform === "win32";
// macOS keeps its own traffic lights, inset into the toolbar (the page leaves
// room for them, see layout.css). Closing the window hides it, as Mac apps
// do; the app quits from the menu or Cmd+Q.
const mac = process.platform === "darwin";
const windowState = () => ({
  fullScreen: win.isFullScreen(),
  maximized: win.isMaximized(),
  own: ownWindowControls,
});
const allowedImage = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
};
// The folder tree follows notes and folders created, renamed or deleted by
// other programs, such as an AI agent writing into the library.
// Which notes link to which, for backlinks and broken links; it follows the
// same folders and changes as the tree.
const linkIndex = createIndex({
  // A large library (a home folder on a network drive) is read for a while:
  // backlinks and search results refresh as it goes.
  onProgress: () => send("links", null),
});
let linksTimer;
// Renames seen recently (other programs' through the watcher, and the
// tree's own), offered when a link is repaired (desktop/rename-memory.mjs).
const renames = createRenameMemory();
const libraryWatch = createLibraryWatch({
  notify: () => send("library", null),
  entryRenamed: (entry) => renames.observe(entry).catch(() => {}),
  noteChanged: (file) =>
    linkIndex.changed(file).then((indexed) => {
      if (!indexed) return;
      clearTimeout(linksTimer);
      linksTimer = setTimeout(() => send("links", null), 300);
    }),
  foldersChanged: () =>
    linkIndex.rescan().then(
      () => send("links", null),
      () => {},
    ),
});
// excluded: folders left out of search and backlinks (in the settings).
// The file-name search of folders outside the library skips them too.
let libraryExcluded = () => false,
  libraryExcludedKey = "",
  libraryRoots = [];
function followLibrary(folders, excluded = []) {
  const list = normalizeExcluded(excluded);
  libraryExcluded = excludedBy(list);
  libraryExcludedKey = list.join("\n");
  libraryRoots = folders.filter((p) => typeof p === "string");
  files.roots = libraryRoots;
  libraryWatch.follow(folders);
  linkIndex.follow(folders, excluded).then(
    () => send("links", null),
    () => {},
  );
}
// Renames and moves made in the tree, with the links that follow them and
// the last one's undo (desktop/note-moves.mjs). Marks and proposals of the
// AI, the recent list and the link index follow at once.
const noteMoves = createNoteMoves({
  files,
  linkIndex,
  undoFile: path.join(app.getPath("userData"), "last-move.json"),
  synced: async (moves, written) => {
    // Names found in folders outside the library are looked for again.
    files.names.reset();
    renames.record(moves);
    await Promise.allSettled([
      aiStore.moveNotes(moves),
      recent.rename(moves),
      linkIndex.moved(moves, written),
    ]);
    send("links", null);
  },
});
// A link or index entry left pointing at a note that is gone, repaired on
// the reader's word (desktop/note-repair.mjs).
const repair = createNoteRepair({
  files,
  renames,
  linkIndex,
  noteMoves,
  roots: () => libraryRoots,
});
// The library's folders, for "Move to…": breadth first, as the library is
// walked (no hidden, software or excluded folders), at most 3000.
async function libraryFolderList() {
  const out = [];
  const queue = libraryRoots.map((root) => ({ folder: root, root }));
  while (queue.length && out.length < 3000) {
    const { folder, root } = queue.shift();
    let entries;
    try {
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    if (folder !== root && isEnvironment(entries.map((e) => e.name))) continue;
    out.push({
      path: folder,
      name: path.basename(folder) || folder,
      rel: [path.basename(root) || root, path.relative(root, folder)]
        .filter(Boolean)
        .join(path.sep),
    });
    for (const entry of entries)
      if (
        entry.isDirectory() &&
        !skippedName(entry.name) &&
        !libraryExcluded(path.join(folder, entry.name))
      )
        queue.push({ folder: path.join(folder, entry.name), root });
  }
  return out;
}
// One watcher per folder, reacting only to the open notes it contains. Unrelated
// files (Downloads, our own .folio-*.tmp saves) no longer trigger disk re-reads.
function watchFile(id) {
  const file = files.file(id).path,
    folder = path.dirname(file),
    name = path.basename(file).toLowerCase();
  const existing = watchers.get(folder);
  if (existing) {
    existing.names.set(name, Date.now());
    return;
  }
  try {
    let timer;
    const entry = { names: new Map([[name, Date.now()]]) };
    entry.watcher = watch(folder, (_type, changed) => {
      // Windows reports the entry name; without one, stay conservative and refresh.
      if (changed && !entry.names.has(String(changed).toLowerCase())) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (win?.isVisible()) send("disk", null);
        else pendingDisk = true;
      }, 180);
    });
    entry.watcher.on("error", () => {
      entry.watcher.close();
      watchers.delete(folder);
    });
    watchers.set(folder, entry);
  } catch {
    /* Focus refresh still works on filesystems without watch support. */
  }
}
// Windows does not rename or remove a folder while a folder below it is
// watched: the watchers at or under it are let go for that (run), and the
// open notes are watched again where they are afterwards.
async function withoutWatchersUnder(folder, run) {
  const under = (p) =>
    p.toLowerCase() === folder.toLowerCase() ||
    p.toLowerCase().startsWith(folder.toLowerCase() + path.sep);
  const names = [];
  for (const [watched, entry] of watchers)
    if (under(watched)) {
      names.push(...[...entry.names.keys()].map((n) => path.join(watched, n)));
      entry.watcher.close();
      watchers.delete(watched);
    }
  try {
    return await run();
  } finally {
    // Where the rename did not happen (or for what is left), as before; the
    // caller watches the notes that moved.
    const was = new Set(names.map((n) => n.toLowerCase()));
    for (const [id, file] of files.files)
      if (was.has(file.path.toLowerCase())) watchFile(id);
  }
}
// Release watchers for notes no open tab references. A just-opened file may not
// be in the renderer's session yet, so keep recent additions for a grace period.
function retainWatchers(fileIds) {
  const open = new Set();
  for (const id of fileIds) {
    try {
      open.add(files.file(id).path.toLowerCase());
    } catch {
      /* Unknown ids are validated by the session handler. */
    }
  }
  const now = Date.now();
  for (const [folder, entry] of watchers) {
    for (const [name, added] of entry.names)
      if (
        !open.has(path.join(folder, name).toLowerCase()) &&
        now - added > 10000
      )
        entry.names.delete(name);
    if (!entry.names.size) {
      entry.watcher.close();
      watchers.delete(folder);
    }
  }
}
// Explicit opens are remembered as recent; restoring last session's tabs is not.
async function openFile(p, { remember = true } = {}) {
  const doc = await files.open(p);
  watchFile(doc.id);
  if (remember)
    recent.add(doc.path).catch((e) => console.warn("Recent list:", e.message));
  return doc;
}
async function acceptArgs(args) {
  for (const arg of args) {
    if (!arg.startsWith("-") && files.openable(arg)) {
      try {
        const doc = await openFile(path.resolve(arg));
        if (ready) send("open", [doc]);
        else pending.push(doc);
      } catch (e) {
        console.warn("Cannot open argument:", e.message);
      }
    }
  }
}
function api(name, callback) {
  ipcMain.handle("folio:" + name, async (event, ...args) => {
    if (
      !win ||
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      !event.senderFrame.url.startsWith("folio://app/")
    )
      throw Error("Untrusted sender");
    return callback(...args);
  });
}
const sessionFile = path.join(app.getPath("userData"), "session.json");
let firstSessionRead = null;
async function readSession() {
  try {
    return JSON.parse(await fs.readFile(sessionFile, "utf8"));
  } catch {
    return {}; /* First run / damaged session. */
  }
}
async function persist(value) {
  // A late write would recreate the folder the data just moved out of.
  if (switchingData) return;
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > 64 * 1024 * 1024)
    throw Error(t("恢复数据过大"));
  await fs.mkdir(path.dirname(sessionFile), { recursive: true });
  const temp = sessionFile + ".tmp";
  const handle = await fs.open(temp, "w");
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  // Antivirus and sync clients briefly lock files on Windows; retry before failing.
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(temp, sessionFile);
      return;
    } catch (error) {
      if (attempt >= 4 || !["EPERM", "EBUSY", "EACCES"].includes(error.code))
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt));
    }
  }
}
// macOS hands files over by event (Finder, Dock, "Open With"), also at
// launch before the app is ready; those wait until the settings are loaded.
let launching = true;
const early = [];
app.on("open-file", (event, file) => {
  event.preventDefault();
  if (launching) early.push(file);
  else acceptArgs([file]).then(showWindow);
});
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("activate", showWindow);
  app.on("second-instance", (_event, argv, workingDirectory) => {
    // A file named relative to where that copy was started.
    acceptArgs(
      argv.map((arg, i) =>
        i &&
        workingDirectory &&
        !arg.startsWith("-") &&
        !path.isAbsolute(arg) &&
        !/^[a-z][a-z0-9+.-]*:/i.test(arg)
          ? path.resolve(workingDirectory, arg)
          : arg,
      ),
    );
    if (
      !argv.includes("--background") ||
      argv.some((arg) => files.openable(arg))
    )
      showWindow();
  });
  app.on("before-quit", (event) => {
    if (!allowClose && ready && win && !win.isDestroyed()) {
      event.preventDefault();
      showWindow();
      send("command", "quit");
    }
  });
  // Started while Chromium initialises: the window needs the saved theme.
  const textRenderingFile = path.join(
    app.getPath("userData"),
    "text-rendering.json",
  );
  const textRendering = createTextRenderingStore({
    file: textRenderingFile,
    initial: readTextRenderingSync(textRenderingFile),
  });
  if (textRendering.status().effective === "grayscale")
    app.commandLine.appendSwitch("disable-lcd-text");
  firstSessionRead = readSession();
  const preferencesRead = integration.load();
  // The page asks for its tabs once the files given on the command line are open.
  let argumentsOpen;
  const launched = new Promise((resolve) => (argumentsOpen = resolve));
  app
    .whenReady()
    .then(async () => {
      await preferencesRead;
      files.otherFormats = integration.otherFormats;
      if (process.platform === "win32")
        app.setAppUserModelId("io.marklore.desktop");
      session.defaultSession.setPermissionRequestHandler(
        (_wc, _permission, done) => done(false),
      );
      session.defaultSession.setPermissionCheckHandler(() => false);
      // Updates refuse chains through broken certificate authorities;
      // otherwise Chromium's own verification stands (-3).
      session
        .fromPartition("marklore-update")
        .setCertificateVerifyProc((request, done) =>
          done(distrusted(request.validatedCertificate) ? -2 : -3),
        );
      session
        .fromPartition("marklore-fonts")
        .setCertificateVerifyProc((request, done) =>
          done(distrusted(request.validatedCertificate) ? -2 : -3),
        );
      // No external HTTP requests from notes, including tracking images. Links open only after confirmation.
      session.defaultSession.webRequest.onBeforeRequest(
        { urls: ["http://*/*", "https://*/*"] },
        (_details, done) => done({ cancel: true }),
      );
      protocol.handle("folio", async (request) => {
        try {
          const url = new URL(request.url);
          if (url.host !== "app") return new Response(null, { status: 403 });
          // A downloaded reading face, from the data folder's fonts\.
          const own = /^\/user-fonts\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(
            url.pathname,
          )?.[1];
          if (own) {
            const file = fonts.path(own);
            if (!file) return new Response(null, { status: 404 });
            return new Response(await fs.readFile(file), {
              headers: {
                "content-type": "font/ttf",
                "X-Content-Type-Options": "nosniff",
              },
            });
          }
          const file = path.resolve(
            dist,
            "." +
              decodeURIComponent(
                url.pathname === "/" ? "/index.html" : url.pathname,
              ),
          );
          if (!within(dist, file)) return new Response(null, { status: 403 });
          const type =
            {
              ".html": "text/html",
              ".js": "text/javascript",
              ".css": "text/css",
              ".woff2": "font/woff2",
              ".woff": "font/woff",
              ".ttf": "font/ttf",
            }[path.extname(file)] || "application/octet-stream";
          return new Response(await fs.readFile(file), {
            headers: {
              "content-type": type,
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch {
          return new Response(null, { status: 404 });
        }
      });
      protocol.handle("folio-asset", async (request) => {
        try {
          const url = new URL(request.url),
            id = url.hostname;
          const file = await files.asset(
            id,
            url.searchParams.get("path") || "",
          );
          const stat = await fs.stat(file);
          if (stat.size > 64 * 1024 * 1024) throw Error("Image too large");
          return new Response(await fs.readFile(file), {
            headers: {
              "content-type": allowedImage[path.extname(file).toLowerCase()],
              "Content-Security-Policy":
                "default-src 'none'; style-src 'unsafe-inline'; sandbox",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch {
          return new Response(null, {
            status: 403,
            headers: { "Cache-Control": "no-store" },
          });
        }
      });
      // Paint the saved theme's page colour before the renderer loads (no light flash in dark mode).
      const dark = (await firstSessionRead).settings?.theme === "dark";
      setLanguage(
        resolveLanguage(
          process.env.FOLIO_LANG || (await firstSessionRead).settings?.language,
          app.getLocale(),
        ),
      );
      win = new BrowserWindow({
        width: 1360,
        height: 920,
        minWidth: 480,
        minHeight: 360,
        show: false,
        autoHideMenuBar: false,
        backgroundColor: dark ? "#202523" : "#f6f5f1",
        title: "Marklore",
        icon: path.join(here, "icons/folio.png"),
        ...automatedWindow,
        ...(ownWindowControls && { titleBarStyle: "hidden" }),
        ...(mac && {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: { x: 14, y: 15 },
        }),
        webPreferences: {
          preload: path.join(here, "preload.cjs"),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          spellcheck: false,
        },
      });
      // The renderer starts loading while the rest is set up below: everything
      // up to the first await runs before it can send a message.
      keepOffScreen(win, screen);
      const loading = win.loadURL("folio://app/");
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.on("show", () => {
        if (pendingDisk) {
          pendingDisk = false;
          send("disk", null);
        }
      });
      let windowShown = false;
      const syncTextRenderingScale = () => {
        if (!windowShown || !win || win.isDestroyed()) return;
        try {
          const display = screen.getDisplayMatching(win.getBounds());
          textRendering.recordScale(display?.scaleFactor);
        } catch {}
      };
      win.once("show", () => {
        windowShown = true;
        syncTextRenderingScale();
      });
      for (const event of ["move", "moved"])
        win.on(event, syncTextRenderingScale);
      screen.on("display-metrics-changed", syncTextRenderingScale);
      win.once("closed", () =>
        screen.removeListener(
          "display-metrics-changed",
          syncTextRenderingScale,
        ),
      );
      // Notes never navigate the window away. The one exception is the page
      // reloading itself (a language change rebuilds the interface).
      win.webContents.on("will-navigate", (event, url) => {
        if (url !== win.webContents.getURL()) event.preventDefault();
      });
      // Full screen and maximise also change by F11, double-click and snapping,
      // and not every path emits its own event: report any change on resize.
      let shownState = "";
      const reportWindowState = () => {
        const state = windowState(),
          key = JSON.stringify(state);
        if (key !== shownState) send("window", state);
        shownState = key;
      };
      for (const event of [
        "resize",
        "enter-full-screen",
        "leave-full-screen",
        "maximize",
        "unmaximize",
      ])
        win.on(event, reportWindowState);
      // Ctrl+wheel: handled here so the page needs no blocking wheel listener.
      win.webContents.on("zoom-changed", (_event, direction) =>
        send("command", direction === "in" ? "zoomIn" : "zoomOut"),
      );
      win.on("app-command", (_event, command) => {
        if (command === "browser-backward") send("command", "back");
        if (command === "browser-forward") send("command", "forward");
      });
      win.on("close", (event) => {
        if (allowClose || !ready) return;
        event.preventDefault();
        send("command", "close");
      });
      // The menu bar has no place for a coloured tray icon; the Dock serves.
      if (!mac) createTray();
      win.once("ready-to-show", () => {
        const backgroundOnly =
          process.argv.includes("--background") &&
          !process.argv.some((arg) => files.openable(arg));
        if (backgroundOnly && tray) return;
        if (inactive) win.showInactive();
        else win.show();
      });
      win.webContents.on("render-process-gone", () => {
        allowClose = true;
      });
      const command = (cmd) => () => send("command", cmd);
      const buildMenu = () =>
        Menu.setApplicationMenu(
          Menu.buildFromTemplate([
            ...(mac ? [{ role: "appMenu" }] : []),
            {
              label: t("文件"),
              submenu: [
                {
                  label: t("打开文件…"),
                  accelerator: "CmdOrCtrl+O",
                  click: command("open"),
                },
                {
                  label: t("打开文件夹…"),
                  accelerator: "CmdOrCtrl+Shift+O",
                  click: command("folder"),
                },
                {
                  label: t("新笔记"),
                  accelerator: "CmdOrCtrl+N",
                  click: command("new"),
                },
                {
                  label: t("新建标签页"),
                  accelerator: "CmdOrCtrl+T",
                  click: command("newTab"),
                },
                {
                  label: t("保存"),
                  accelerator: "CmdOrCtrl+S",
                  click: command("save"),
                },
                {
                  label: t("另存为…"),
                  accelerator: "CmdOrCtrl+Shift+S",
                  click: command("saveAs"),
                },
                ...(mac ? [] : [{ type: "separator" }, { role: "quit" }]),
              ],
            },
            {
              label: t("编辑"),
              submenu: [
                { role: "undo" },
                { role: "redo" },
                { type: "separator" },
                { role: "cut" },
                { role: "copy" },
                { role: "paste" },
                { role: "selectAll" },
              ],
            },
            {
              label: t("查看"),
              submenu: [
                {
                  label: t("刷新当前笔记"),
                  accelerator: "CmdOrCtrl+R",
                  click: command("refresh"),
                },
                {
                  label: t("阅读"),
                  accelerator: "CmdOrCtrl+1",
                  click: command("read"),
                },
                {
                  label: t("编辑"),
                  accelerator: "CmdOrCtrl+2",
                  click: command("edit"),
                },
                {
                  label: t("源码"),
                  accelerator: "CmdOrCtrl+3",
                  click: command("source"),
                },
                { role: "togglefullscreen" },
              ],
            },
            ...(mac ? [{ role: "windowMenu" }] : []),
          ]),
        );
      buildMenu();
      rebuildLocalized = () => {
        buildMenu();
        if (process.platform !== "darwin") win?.setMenuBarVisibility(false);
        updateTray();
        recent.refreshJumpList().catch(() => {});
      };
      // Keep native accelerators, but not the menu strip (including on Alt).
      // Auto-hide would let Alt reveal the strip again, so it stays disabled.
      if (process.platform !== "darwin") win.setMenuBarVisibility(false);
      api("openDropped", async (paths) => {
        if (
          !Array.isArray(paths) ||
          paths.length > 100 ||
          paths.some((p) => typeof p !== "string" || !path.isAbsolute(p))
        )
          throw Error(t("无效拖入文件"));
        const documents = [],
          errors = [];
        for (const file of new Set(paths)) {
          if (!files.openable(file)) {
            errors.push(
              t("{name}：不支持的文件类型", { name: path.basename(file) }),
            );
            continue;
          }
          try {
            documents.push(await openFile(file));
          } catch (error) {
            errors.push(
              t("{name}：{error}", {
                name: path.basename(file),
                error: error.message,
              }),
            );
          }
        }
        return { documents, errors };
      });
      for (const [name, handler] of Object.entries(ai.handlers))
        api(name, handler);
      ai.start();
      api("copyText", (text) => {
        if (
          typeof text !== "string" ||
          Buffer.byteLength(text, "utf8") > 32 * 1024 * 1024
        )
          throw Error(t("复制内容过大或格式无效"));
        clipboard.writeText(text);
      });
      api("windowState", windowState);
      api("windowAction", (action) => {
        if (action === "minimize") win.minimize();
        else if (action === "maximize")
          win.isMaximized() ? win.unmaximize() : win.maximize();
        else if (action === "fullScreen")
          win.setFullScreen(!win.isFullScreen());
        // Same path as the system close: unsaved notes are asked about first.
        else if (action === "close") win.close();
        else throw Error(t("无效窗口操作"));
      });
      const desktopState = async () => ({
        ...(await integration.status()),
        trayAvailable: Boolean(tray),
        update: updater.status(),
        index: indexKind(),
        portable: {
          // A Mac app is a signed-or-not bundle: nothing is written inside it.
          available:
            !mac &&
            app.isPackaged &&
            !profile &&
            !isInstalled(process.execPath),
          installed: app.isPackaged && isInstalled(process.execPath),
          on: portable,
          folder: portableDir(process.execPath),
        },
      });
      api("desktopStatus", desktopState);
      api("textRendering", () => textRendering.status());
      api("setTextRendering", (mode) => textRendering.setMode(mode));
      api("desktopAction", (action) =>
        desktopAction(async () => {
          if (!action || typeof action !== "object")
            throw Error(t("无效系统操作"));
          switch (action.type) {
            case "background":
              if (!tray && action.value)
                throw Error(t("托盘不可用，无法隐藏窗口"));
              await integration.setBackground(action.value);
              break;
            case "startup":
              integration.setStartup(action.value);
              break;
            case "register":
              await integration.register();
              break;
            case "otherFormats":
              await integration.setOtherFormats(action.value);
              files.otherFormats = integration.otherFormats;
              break;
            case "defaults":
              await integration.defaults();
              break;
            case "startupSettings":
              await integration.startupSettings();
              break;
            case "updateAuto":
              await integration.setCheckUpdates(action.value);
              break;
            case "updateCheck":
              await updater.check();
              break;
            case "updateDownload":
              await updater.prepare();
              break;
            case "updatePage":
              await shell.openExternal(
                updater.status().page ||
                  "https://github.com/Zhihua-Lee/marklore/releases/latest",
              );
              break;
            case "updateApply": {
              // The renderer flushed tabs and drafts first; let them land.
              await sessionWrite.catch(() => {});
              await updater.apply();
              setTimeout(() => {
                allowClose = true;
                app.exit(0);
              }, 150);
              return { ...(await desktopState()), restarting: true };
            }
            case "portable": {
              if (!app.isPackaged || profile)
                throw Error(t("便携模式仅在打包版可用"));
              if (Boolean(action.value) === portable) break;
              // The renderer flushed tabs and drafts first; let it land.
              await sessionWrite.catch(() => {});
              switchingData = true;
              try {
                if (action.value)
                  await enablePortable({
                    executable: process.execPath,
                    current: app.getPath("userData"),
                  });
                else
                  await disablePortable({
                    executable: process.execPath,
                    fallback: profileData,
                  });
              } catch (error) {
                switchingData = false;
                throw error;
              }
              // Restart into the other folder; everything is already saved.
              setTimeout(() => {
                if (!process.env.FOLIO_NO_RELAUNCH) app.relaunch();
                allowClose = true;
                app.exit(0);
              }, 150);
              return { ...(await desktopState()), restarting: true };
            }
            default:
              throw Error(t("无效系统操作"));
          }
          updateTray();
          return desktopState();
        }),
      );
      api(
        "exportNote",
        createExporter({
          BrowserWindow,
          dialog,
          owner: () => win,
          files,
          dist,
          noticesPath: app.isPackaged
            ? path.join(
                path.dirname(process.execPath),
                "THIRD-PARTY-NOTICES.txt",
              )
            : path.join(dist, "../THIRD-PARTY-NOTICES.txt"),
          fontPath: (name) => fonts.path(name),
        }),
      );
      // Reading faces downloaded on request (desktop/fonts.mjs) and the
      // families installed on the system (desktop/system-fonts.mjs), for
      // Settings' font lists.
      api("fonts", () => fonts.status());
      api("fontAction", async (action) => {
        if (!action || typeof action !== "object" || !fontPack(action.id))
          throw Error(t("未知字体"));
        if (action.type === "download") {
          // Runs on; its progress and result arrive as "fonts" events.
          fonts.download(action.id).catch(() => {});
          return fonts.status();
        }
        if (action.type === "cancel") return fonts.cancel(action.id);
        if (action.type === "remove") return fonts.remove(action.id);
        throw Error(t("未知字体"));
      });
      let systemFamilies = null;
      api(
        "systemFonts",
        () =>
          (systemFamilies ??= scanSystemFonts().catch((error) => {
            systemFamilies = null;
            throw error;
          })),
      );
      api("pickFiles", async () => {
        const result = await dialog.showOpenDialog(win, {
          properties: ["openFile", "multiSelections"],
          filters: [
            // One filter, so turned-on other formats show without a switch.
            files.otherFormats
              ? {
                  name: "Markdown / Text / Diff",
                  extensions: [
                    ...["md", "markdown", "mdown", "mkd", "txt"],
                    ...["diff", "patch"],
                  ],
                }
              : {
                  name: "Markdown / Text",
                  extensions: ["md", "markdown", "mdown", "mkd", "txt"],
                },
          ],
        });
        return Promise.all(result.filePaths.map(openFile));
      });
      api("pickFolder", async (fileId = null) => {
        const r = await dialog.showOpenDialog(win, {
          ...(fileId
            ? { defaultPath: path.dirname(files.file(fileId).path) }
            : {}),
          properties: ["openDirectory"],
        });
        return r.filePaths[0] ? files.directory(r.filePaths[0]) : null;
      });
      api("pickImage", async (fileId) => {
        const file = files.file(fileId);
        const result = await dialog.showOpenDialog(win, {
          title: t("插入图片（复制到笔记旁的 assets 文件夹）"),
          defaultPath: path.dirname(file.path),
          properties: ["openFile"],
          filters: [
            {
              name: t("图片"),
              extensions: [
                "png",
                "jpg",
                "jpeg",
                "gif",
                "webp",
                "bmp",
                "avif",
                "svg",
              ],
            },
          ],
        });
        return result.canceled || !result.filePaths[0]
          ? null
          : files.importImage(fileId, result.filePaths[0]);
      });
      api("insertImages", async (fileId, items) => {
        files.file(fileId);
        if (!Array.isArray(items) || !items.length || items.length > 20)
          throw Error(t("每次可插入 1–20 张图片"));
        const images = [],
          errors = [];
        let total = 0;
        for (const item of items) {
          try {
            if (typeof item?.path === "string" && path.isAbsolute(item.path)) {
              const stat = await fs.stat(item.path);
              total += stat.size;
              if (total > 64 * 1024 * 1024)
                throw Error(t("图片合计超过 64 MB"));
              images.push(await files.importImage(fileId, item.path));
            } else {
              if (
                !(item?.bytes instanceof Uint8Array) ||
                !item.bytes.length ||
                item.bytes.length > 32 * 1024 * 1024
              )
                throw Error(t("剪贴板图片无效或超过 32 MB"));
              total += item.bytes.length;
              if (total > 64 * 1024 * 1024)
                throw Error(t("图片合计超过 64 MB"));
              const image = nativeImage.createFromBuffer(
                Buffer.from(item.bytes),
              );
              const size = image.getSize();
              if (image.isEmpty() || size.width * size.height > 40_000_000)
                throw Error(t("无法读取剪贴板图片，或图片尺寸过大"));
              images.push(
                await files.importImageBytes(
                  fileId,
                  image.toPNG(),
                  ".png",
                  t("粘贴图片"),
                ),
              );
            }
          } catch (error) {
            errors.push(error.message);
          }
        }
        return { images, errors };
      });
      api("list", (id) => files.list(id));
      api("reorderIndex", (id, move) => files.reorderIndex(id, move));
      // A folder's index from the tree: one operation (folder-index.mjs
      // applyIndexOp), backed up; a new index for a folder without one.
      api("editIndex", (id, op) => files.editIndex(id, op));
      api("createIndex", (id) => files.createIndex(id));
      // The same operations on an index's text (a draft), nothing written.
      api("applyIndexOp", (text, op) => {
        if (typeof text !== "string" || text.length > 4 * 1024 * 1024)
          throw Error(t("目录文件过大"));
        return applyIndexOp(text, op);
      });
      api("currentFolder", (id) => files.currentFolder(id));
      // Open notes with unsaved changes, as the page names them: never
      // written under it (it applies the same changes to their drafts).
      const draftsOf = (value) =>
        Array.isArray(value)
          ? value.filter((p) => typeof p === "string").slice(0, 500)
          : [];
      // The index files a rename or move updates anyway (not asked about).
      const ownIndexes = async (...folders) =>
        (
          await Promise.all(
            folders.map((folder) => files.indexFile(folder).catch(() => null)),
          )
        ).filter(Boolean);
      // Windows does not rename or move a folder that has watched folders
      // below it: release the watchers under each entry moved.
      const withoutWatchersUnderAll = (paths, run) =>
        paths.reduceRight(
          (inner, p) => () => withoutWatchersUnder(p, inner),
          run,
        )();
      // The tree's own file operations, inside folders it lists.
      api("createEntry", async (id, name, kind, text, place) => {
        const created = await files.createEntry(id, name, kind, text, {
          under: place?.under ?? null,
          list: place?.list !== false,
          drafts: draftsOf(place?.drafts),
        });
        return created.directory
          ? created
          : { ...(await openFile(created.path)), index: created.index };
      });
      // Before a rename: the notes whose links would change.
      // A rename by name (note-names.mjs): { title: the note's new heading
      // as typed, or a folder's name; previous: the heading before a save
      // that changed it }. The name on disk is made from the title.
      const nameOptions = (options) => ({
        title: typeof options?.title === "string" ? options.title : null,
        previous:
          typeof options?.previous === "string" ? options.previous : null,
        ext: typeof options?.ext === "string" ? options.ext : null,
      });
      api("planRename", async (id, name, newName, options = {}) => {
        const plan = await files.renameDetails(
          id,
          name,
          newName,
          nameOptions(options),
        );
        const { source, target } = plan;
        const moves = target === source ? [] : [[source, target]];
        return {
          moves,
          newName: plan.newName,
          anchors: plan.anchors,
          // The library still being read: some links may not be listed.
          indexing: linkIndex.indexing,
          affected:
            moves.length || plan.anchors.length
              ? await noteMoves.plan(moves, {
                  skip: await ownIndexes(path.dirname(source)),
                  anchors: plan.anchors,
                })
              : [],
        };
      });
      // options: { links: rewrite the notes that link to it, drafts, title,
      // previous }.
      api("renameEntry", async (id, name, newName, options = {}) => {
        const named = nameOptions(options);
        const plan = await files.renameDetails(id, name, newName, named);
        const { source, target } = plan;
        const drafts = draftsOf(options?.drafts);
        const result = await withoutWatchersUnder(source, () =>
          noteMoves.run({
            label: { kind: "rename", name, to: plan.newName },
            moves: target === source ? [] : [[source, target]],
            links: Boolean(options?.links),
            drafts,
            anchors: plan.anchors,
            perform: () =>
              files.renameEntry(id, name, plan.newName, { drafts, ...named }),
          }),
        );
        for (const file of result.files) watchFile(file.id);
        return result;
      });
      // Before a move to another folder: its child pages, and the notes
      // whose links would change without them and with them.
      api("planMove", async (id, name, dest) => {
        const alone = await files.movePlan(id, name, dest);
        // Child pages that cannot go along (a name taken there) are said
        // so, not hidden.
        let childrenError = null;
        const along = alone.children.length
          ? await files
              .movePlan(id, name, dest, { children: true })
              .catch((error) => {
                childrenError = error.message;
                return null;
              })
          : null;
        const skip = await ownIndexes(alone.from, alone.to);
        return {
          directory: alone.directory,
          indexing: linkIndex.indexing,
          to: alone.to,
          children: along ? alone.children : [],
          childrenError,
          moves: alone.moves,
          movesWith: along?.moves ?? null,
          affected: await noteMoves.plan(alone.moves, { skip }),
          affectedWith: along
            ? await noteMoves.plan(along.moves, { skip })
            : null,
        };
      });
      // options: { children: its child pages too, links, drafts }.
      api("moveEntry", async (id, name, dest, options = {}) => {
        const children = Boolean(options?.children);
        const plan = await files.movePlan(id, name, dest, { children });
        const drafts = draftsOf(options?.drafts);
        const result = await withoutWatchersUnderAll(
          plan.moves.map(([source]) => source),
          () =>
            noteMoves.run({
              label: {
                kind: "move",
                name,
                to: path.basename(plan.to) || plan.to,
              },
              moves: plan.moves,
              links: Boolean(options?.links),
              drafts,
              perform: () =>
                files.moveEntry(id, name, dest, { children, drafts }),
            }),
        );
        for (const file of result.files) watchFile(file.id);
        return result;
      });
      // "Unify names" of a folder (files.mjs unifyPlan): what would change,
      // then the change as one batch, links followed, undone in one step.
      // only: one note of the folder (its file name).
      const unifyOptions = (options) => ({
        deep: Boolean(options?.deep) && typeof options?.only !== "string",
        only: typeof options?.only === "string" ? options.only : null,
        drafts: draftsOf(options?.drafts),
      });
      api("planUnify", (id, options = {}) =>
        files.unifyPlan(id, unifyOptions(options)),
      );
      api("unifyNames", async (id, options = {}) => {
        const opts = unifyOptions(options);
        const plan = await files.unifyPlan(id, opts);
        // Only what the reader was shown: anything changed since, they look again.
        if (
          typeof options?.expect === "string" &&
          unifyKey(plan.notes) !== options.expect
        )
          throw Error(t("文件夹在检查后有变化，请重新统一名字"));
        const moves = plan.notes
          .filter((change) => change.to)
          .map((change) => [change.path, path.join(change.folder, change.to)]);
        const result = await withoutWatchersUnderAll(
          moves.map(([source]) => source),
          () =>
            noteMoves.run({
              label: {
                kind: "unify",
                name: path.basename(plan.folder) || plan.folder,
                to: "",
              },
              moves,
              links: true,
              drafts: opts.drafts,
              perform: () => files.unifyNames(plan, opts),
            }),
        );
        for (const file of result.files) watchFile(file.id);
        return { ...result, changed: plan.notes.length };
      });
      api("folderIndex", (id) => files.folderIndex(id));
      api("folderIndexText", (id) => files.folderIndexText(id));
      api("lastMove", () => noteMoves.last());
      api("undoMove", async (drafts) => {
        const result = await noteMoves.undo({
          drafts: draftsOf(drafts),
          relocate: (from, to) =>
            withoutWatchersUnder(from, () => files.relocate(from, to)),
        });
        for (const file of result.files) watchFile(file.id);
        return result;
      });
      // The folders a note or folder may move to ("Move to…").
      api("libraryFolders", () => libraryFolderList());
      // Repair after outside changes (note-repair.mjs). A note is named by
      // its path; a link by its href as written in the note's file.
      // What can be done about a link: { target, name, missing,
      // candidates: [{ path, name, rel, reason }], creatable }.
      api("repairOptions", (file, href) => repair.options(file, href));
      // action: { kind: "relocate", to } | { kind: "remove" } |
      // { kind: "create" }; a note open with unsaved changes (drafts) gets
      // { draft } back instead of being written.
      api("repairLink", (file, href, action, drafts) =>
        repair.apply(file, href, action, { drafts: draftsOf(drafts) }),
      );
      // A folder's index entries whose note or folder is gone, each with
      // what it may point at instead.
      api("indexIssues", async (id) => {
        const issues = await files.indexIssues(id);
        if (!issues.index) return issues;
        return {
          index: issues.index,
          missing: await Promise.all(
            issues.missing.map(async (entry) => ({
              ...entry,
              candidates: (await repair.options(issues.index, entry.href))
                .candidates,
            })),
          ),
        };
      });
      api("trashEntry", async (id, name, options) => {
        const drafts = Array.isArray(options)
          ? draftsOf(options)
          : draftsOf(options?.drafts);
        const unlist = Array.isArray(options)
          ? true
          : options?.unlist !== false;
        const target = await files.childPath(id, name);
        // Not while a note at or under it is being saved.
        files.checkUnlocked(target);
        if (unlist && !isIndexName(name))
          await files.checkIndexSaved(path.dirname(target), drafts);
        await withoutWatchersUnder(target, () => shell.trashItem(target));
        // Its folder's index no longer lists it; its marks, pending
        // proposals, recent entry and links go with it.
        const index = unlist
          ? await files
              .unlistEntry(path.dirname(target), name, { drafts })
              .catch((e) => ({ error: e.message }))
          : null;
        await Promise.allSettled([
          aiStore.trashNotes([target]),
          recent.remove([target]),
        ]);
        if (linkIndex.forget([target])) send("links", null);
        return { path: target, index };
      });
      api("revealEntry", async (id, name = null) =>
        shell.showItemInFolder(
          name ? await files.childPath(id, name) : files.folderPath(id),
        ),
      );
      api("search", (ids, query) => {
        if (
          !Array.isArray(ids) ||
          ids.length > 10 ||
          typeof query !== "string" ||
          query.length > 200
        )
          throw Error(t("无效搜索"));
        return files.search(ids, query, {
          excluded: libraryExcluded,
          excludedKey: libraryExcludedKey,
        });
      });
      // Full-text search in the library's notes (the link index holds them).
      api("searchText", (query) => {
        if (typeof query !== "string" || query.length > 200)
          throw Error(t("无效搜索"));
        // Return up to 50 hits per note so "+N more" can reveal them in place.
        return linkIndex.search(query, { maxHits: 50 });
      });
      // Open a note found by searchText; only notes in the library index.
      api("openFromLibrary", (p) => {
        if (typeof p !== "string" || !linkIndex.has(p))
          throw Error(t("该笔记不在笔记库中"));
        return openFile(p);
      });
      api("openChild", async (id, name) => {
        const doc = await files.openChild(id, name);
        watchFile(doc.id);
        return doc;
      });
      api("read", (id, version) => files.read(id, version));
      api("preview", (id, href) => files.preview(id, href));
      api("previewChild", (id, name) => files.previewChild(id, name));
      api("breadcrumb", (query) => files.breadcrumb(query));
      // Links from other notes in the library to this one: where each comes
      // from, in what sentence, and an href (relative to this note) that
      // opens the source at the link (#L12C5).
      api("backlinks", async (id) => {
        const file = files.file(id).path,
          base = path.dirname(file);
        // A folder's index lists every note in it: not counted as a link
        // to the note (its broken links are still shown in it).
        return (await linkIndex.backlinks(file))
          .filter((link) => !isIndexName(path.basename(link.source)))
          .map((link) => ({
            source: link.source,
            name: path.basename(link.source),
            href:
              encodeURI(
                path.relative(base, link.source).split(path.sep).join("/"),
              ).replace(/[#?]/g, (c) => (c === "#" ? "%23" : "%3F")) +
              `#L${link.line}C${link.column}`,
            fragment: link.fragment,
            section: link.section,
            snippet: link.snippet,
          }));
      });
      // Notes in the library and their anchors, with paths relative to this
      // note, for picking a link target ("" is this note itself).
      api("linkTargets", async (id) => {
        const file = files.file(id).path,
          base = path.dirname(file),
          self = file.toLowerCase();
        return (await linkIndex.notes()).map((note) => ({
          name: path.basename(note.path),
          rel:
            note.path.toLowerCase() === self
              ? ""
              : path.relative(base, note.path).split(path.sep).join("/"),
          anchors: note.anchors
            .filter((anchor) => !anchor.heading)
            .slice(0, 300)
            .map(({ id, kind, label, level }) => ({ id, kind, label, level })),
        }));
      });
      // For each href in this note: "ok", "missing-file" or "missing-anchor".
      api("linkStatus", async (id, hrefs) => {
        if (!Array.isArray(hrefs) || hrefs.length > 2000)
          throw Error(t("无效链接"));
        const file = files.file(id).path;
        return Promise.all(
          hrefs.map((href) =>
            typeof href === "string" && href.length <= 8192
              ? linkIndex.status(file, href).catch(() => "ok")
              : "ok",
          ),
        );
      });
      api("save", (id, text, version) => files.save(id, text, version));
      api("saveAs", async (text, name, excludedIds = [], context = null) => {
        if (
          typeof text !== "string" ||
          Buffer.byteLength(text) > 32 * 1024 * 1024
        )
          throw Error(t("文档过大"));
        if (!Array.isArray(excludedIds) || excludedIds.length > 100)
          throw Error(t("无效的已打开标签列表"));
        const excludedPaths = excludedIds.map((id) => files.file(id).path);
        let filePath = null;
        if (context?.fileId) {
          try {
            filePath = files.file(context.fileId).path;
          } catch {}
        }
        const rootPath =
          context?.rootId && files.directories.has(context.rootId)
            ? files.folderPath(context.rootId)
            : libraryRoots[0] || null;
        const result = await dialog.showSaveDialog(win, {
          defaultPath: defaultSavePath(name, { filePath, rootPath }),
          filters: [{ name: "Markdown", extensions: ["md"] }],
        });
        if (!result.filePath) return null;
        let destination;
        try {
          destination = await realPath(result.filePath);
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
        }
        if (destination && excludedPaths.includes(destination))
          throw Error(
            t(
              "目标已在其他标签页打开，请切换到该标签页保存，或选择其他文件名。",
            ),
          );
        // Capture the chosen destination baseline; save() checks again before committing.
        try {
          await fs.writeFile(result.filePath, "", { flag: "wx" });
        } catch (e) {
          if (e.code !== "EEXIST") throw e;
        }
        const target = await openFile(result.filePath),
          saved = await files.save(target.id, text, target.version);
        if (saved.conflict) throw Error(t("目标文件在保存前发生变化"));
        return { ...target, text, version: saved.version };
      });
      api("recentFiles", () => recent.list());
      // Reopen only what this process itself recorded; no arbitrary paths.
      api("openRecent", async (p) => {
        if (typeof p !== "string" || !(await recent.has(p)))
          throw Error(t("该文件不在最近打开列表中"));
        return openFile(p);
      });
      api("clearRecent", () => recent.clear());
      api("reveal", (id) => shell.showItemInFolder(files.file(id).path));
      api("imageInfo", async (id, href, options) => {
        try {
          const info = await files.imageInfo(id, href);
          // The density recorded in an image it may show (src/image-density.js).
          if (options?.density && info.authorized)
            info.density = await fileDensity(info.path);
          return info;
        } catch (error) {
          return {
            error:
              error.code === "ENOENT"
                ? t("找不到图片文件，请检查路径或同步状态。")
                : error.message,
          };
        }
      });
      api("allowImage", async (id, href) => {
        const info = await files.imageInfo(id, href);
        if (info.authorized) return true;
        const result = await dialog.showMessageBox(win, {
          message: t("允许笔记加载此本地图片？"),
          detail:
            info.path +
            "\n\n" +
            t(
              "目录授权仅用于图片，不授予其他文件的读取权限。可选择仅在本次运行中加载此图片。",
            ),
          buttons: [t("取消"), t("仅本次加载"), t("记住此图片目录")],
          defaultId: 0,
          cancelId: 0,
        });
        if (![1, 2].includes(result.response)) return false;
        if ((await files.imageInfo(id, href)).path !== info.path)
          throw Error(t("图片路径已改变，请重试。"));
        if (result.response === 1) files.imageFiles.add(info.path);
        else {
          files.imageDirectories.add(path.dirname(info.path));
          savedSession.imageDirectories = [...files.imageDirectories];
          sessionWrite = sessionWrite
            .catch(() => {})
            .then(() => persist(savedSession));
          await sessionWrite;
        }
        return true;
      });
      api(
        "link",
        createLinkOpener({ files, dialog, shell, owner: () => win, openFile }),
      );
      api("session", (value) => {
        if (!value || !Array.isArray(value.tabs))
          throw Error("Invalid session");
        // A language change in Aa arrives with the settings.
        applyLanguage(value.settings?.language);
        if (value.tabs.length > 100)
          throw Error(
            t(
              "最多恢复 100 个标签；请先保存并关闭多余标签。现有恢复数据未改动。",
            ),
          );
        // Resolve document paths from native handles; renderer cannot plant arbitrary reopen paths.
        const tabs = value.tabs.map(({ keepDraft, ...tab }) => {
          // Unchanged drafts arrive as a reference to the copy received earlier.
          if (keepDraft) {
            const kept = draftCache.get(tab.id);
            if (!kept) throw Error(t("恢复草稿需要重新发送"));
            Object.assign(tab, kept);
          }
          return {
            ...tab,
            path: tab.fileId ? files.file(tab.fileId).path : null,
            generatedPath:
              tab.generatedFolderId &&
              files.directories.has(tab.generatedFolderId)
                ? files.folderPath(tab.generatedFolderId)
                : null,
          };
        });
        draftCache.clear();
        for (const tab of tabs)
          if (typeof tab.draft === "string")
            draftCache.set(tab.id, {
              draft: tab.draft,
              base: tab.base,
              version: tab.version,
            });
        dirty = tabs.some((tab) => typeof tab.draft === "string");
        retainWatchers(value.tabs.map((tab) => tab.fileId).filter(Boolean));
        const roots = (value.roots || [])
          .map((id) => files.directories.get(id))
          .filter(Boolean);
        followLibrary(roots, value.settings?.searchExclude);
        ai.sync(roots, value.settings).catch((e) =>
          console.warn("AI access:", e.message),
        );
        savedSession = {
          ...value,
          tabs,
          roots,
          imageDirectories: [...files.imageDirectories],
        };
        sessionWrite = sessionWrite
          .catch(() => {})
          .then(() => persist(savedSession));
        return sessionWrite;
      });
      api("closeReady", async (intent = "close", flushError = null) => {
        if (!["close", "hide", "quit"].includes(intent))
          throw Error(t("无效关闭操作"));
        // A failed recovery write (full disk, locked file, size limit) must not
        // trap the user in a window that can never close.
        let failure =
          typeof flushError === "string" ? flushError.slice(0, 500) : null;
        try {
          await sessionWrite;
        } catch (error) {
          failure ??= error.message;
        }
        if (
          (mac && intent === "close") ||
          (tray &&
            (intent === "hide" ||
              (intent === "close" && integration.closeToTray)))
        ) {
          win.hide();
          return;
        }
        if (failure) {
          showWindow();
          const r = await dialog.showMessageBox(win, {
            type: "error",
            buttons: [t("取消"), t("仍然退出")],
            defaultId: 0,
            cancelId: 0,
            message: t("恢复数据未能写入"),
            detail: `${failure}\n\n${dirty ? t("未保存的草稿不会在下次启动时恢复。建议取消，先保存笔记。") : t("下次启动时可能无法恢复标签页和阅读位置。")}`,
          });
          if (r.response !== 1) return;
          allowClose = true;
          app.quit();
          return;
        }
        if (dirty) {
          showWindow();
          const r = await dialog.showMessageBox(win, {
            type: "warning",
            buttons: [t("取消"), t("退出并保留恢复草稿")],
            defaultId: 0,
            cancelId: 0,
            message: t("有未保存的笔记"),
            detail: t(
              "恢复草稿已写入本机，下次启动时恢复；原文件不会自动覆盖。",
            ),
          });
          if (r.response !== 1) return;
        }
        allowClose = true;
        app.quit();
      });
      // A long note's render (its formulas, tables and diagrams) leaves much
      // garbage that Chromium keeps until memory runs short: about 90 MB on
      // an 1,800-line note. Once the page has been quiet, V8's low-memory
      // collection (which also compacts Blink's heap) gives it back. It takes
      // ~0.2 s on such a note, so only for a large renderer, at most once a
      // minute.
      let memoryReleased = 0;
      api("releaseMemory", async () => {
        if (Date.now() - memoryReleased < 60000) return false;
        const pid = win.webContents.getOSProcessId(),
          memory = app.getAppMetrics().find((m) => m.pid === pid)?.memory;
        const kb = memory?.privateBytes ?? memory?.workingSetSize ?? 0;
        if (kb < 200 * 1024) return false;
        const debug = win.webContents.debugger;
        if (debug.isAttached()) return false;
        memoryReleased = Date.now();
        try {
          debug.attach("1.3");
          await debug.sendCommand("HeapProfiler.collectGarbage");
          return true;
        } catch {
          return false; // DevTools are open, or the page went away.
        } finally {
          if (debug.isAttached()) debug.detach();
        }
      });
      api("ready", async () => {
        await launched;
        // The first boot reuses the read started before the window existed; a
        // renderer reload must see what was persisted since.
        const old = await (firstSessionRead || readSession());
        firstSessionRead = null;
        savedSession = old;
        for (const folder of (Array.isArray(old.imageDirectories)
          ? old.imageDirectories
          : []
        ).slice(0, 100)) {
          try {
            if (
              typeof folder === "string" &&
              path.isAbsolute(folder) &&
              (await realPath(folder)) === folder &&
              (await fs.stat(folder)).isDirectory()
            )
              files.imageDirectories.add(folder);
          } catch {
            /* Removed or changed image directories require fresh consent. */
          }
        }
        const restored = [];
        for (const tab of (old.tabs || []).slice(0, 100)) {
          try {
            let generated = null;
            if (tab.generatedPath && !tab.path) {
              generated = await files.directory(tab.generatedPath);
              if (!(await fs.stat(generated.path)).isDirectory())
                throw Error(t("未授权的文件夹"));
            }
            restored.push({
              ...tab,
              document: tab.path
                ? await openFile(tab.path, { remember: false })
                : null,
              ...(generated ? { generated } : {}),
            });
          } catch {
            if (typeof tab.draft === "string")
              restored.push({ ...tab, path: null, document: null });
          }
        }
        const roots = [];
        for (const p of (old.roots || []).slice(0, 10)) {
          try {
            roots.push(await files.directory(p));
          } catch {}
        }
        followLibrary(
          roots.map((root) => root.path),
          old.settings?.searchExclude,
        );
        ai.sync(
          roots.map((root) => root.path),
          old.settings,
        ).catch((e) => console.warn("AI access:", e.message));
        ready = true;
        if (!updatesStarted) {
          updatesStarted = true;
          startUpdates();
        }
        const incoming = pending;
        pending = [];
        return {
          restored,
          incoming,
          roots,
          settings: old.settings || {},
          active: old.active,
        };
      });
      setImmediate(() => recent.refreshJumpList().catch(() => {}));
      await acceptArgs(process.argv.slice(app.isPackaged ? 1 : 2));
      launching = false;
      await acceptArgs(early.splice(0));
      argumentsOpen();
      await loading;
      app.on("window-all-closed", () => {
        if (!mac) app.quit();
      });
      app.on("will-quit", () => {
        libraryWatch.close();
        ai.close();
        destroyTray();
        for (const entry of watchers.values()) entry.watcher.close();
        watchers.clear();
      });
    })
    .catch((error) => {
      console.error(error);
      // An automated run reports it on stderr, without a modal box on screen.
      if (!inactive) dialog.showErrorBox(t("Marklore 启动失败"), error.message);
      app.exit(1);
    });
}
