// Downloads the reading faces Marklore does not bundle (desktop/font-catalog.mjs)
// into the data folder's fonts\ and keeps their state for Settings. Only on
// the owner's request: choosing a face that is not on disk, or 下载 in its
// row. Each file streams to a temporary file beside the cache, is checked
// against the release manifest's SHA-256 (which must match the hash this
// app was built with), and only then takes its name. A failed or mismatched
// download is deleted and reported, never used; an interrupted one starts
// again from the beginning.
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import {
  FONT_FILES,
  FONT_PACKS,
  MANIFEST_NAME,
  parseManifest,
  expectedEntry,
  packState,
} from "./font-catalog.mjs";

const RECORD = "verified.json";
const PART = ".part";

// Network failures (no connection, no name, refused) as against a server
// answering with an error.
export const offlineError = (error) =>
  /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|ERR_CONNECTION_TIMED_OUT|ERR_PROXY|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|fetch failed/i.test(
    `${error?.message || ""} ${error?.cause?.code || ""} ${error?.cause?.message || ""}`,
  );

export function createFonts({
  dir,
  feed,
  fetch,
  files = FONT_FILES,
  packs = FONT_PACKS,
  onChange = () => {},
  messages = {},
}) {
  const say = (key, fallback) =>
    (typeof messages === "function" ? messages(key) : messages[key]) ||
    fallback;
  const base = feed.endsWith("/") ? feed : feed + "/";
  // id → { state, received, error }
  const states = Object.fromEntries(
    files.map((f) => [f.id, { state: "absent", received: 0 }]),
  );
  const running = new Map(); // pack id → AbortController
  let record = {},
    manifest = null,
    offline = false,
    loaded = null,
    changeTimer = null;
  const status = () => ({
    feed: base,
    offline,
    files: Object.fromEntries(
      files.map((f) => [
        f.id,
        { ...states[f.id], ready: states[f.id].state === "ready" },
      ]),
    ),
    packs: Object.fromEntries(
      packs.map((p) => [p.id, { size: p.size, ...packState(p, states) }]),
    ),
  });
  // Progress is reported at most every 150 ms; a state change at once.
  const changed = (now = true) => {
    if (now) {
      clearTimeout(changeTimer);
      changeTimer = null;
      onChange(status());
    } else
      changeTimer ??= setTimeout(() => {
        changeTimer = null;
        onChange(status());
      }, 150);
  };
  const saveRecord = async () => {
    await fs.mkdir(dir, { recursive: true });
    const temp = path.join(dir, RECORD + ".tmp");
    await fs.writeFile(temp, JSON.stringify(record, null, 1));
    await fs.rename(temp, path.join(dir, RECORD));
  };
  // A file counts as downloaded when the record of its check matches what
  // is on disk (size and time); it is not hashed again at each start.
  async function load() {
    try {
      record = JSON.parse(await fs.readFile(path.join(dir, RECORD), "utf8"));
      if (!record || typeof record !== "object") record = {};
    } catch {
      record = {};
    }
    for (const f of files) {
      const seen = record[f.file];
      try {
        const stat = await fs.stat(path.join(dir, f.file));
        if (
          seen &&
          seen.sha256 === f.sha256 &&
          stat.size === f.size &&
          Math.abs(stat.mtimeMs - seen.mtimeMs) < 2
        )
          states[f.id] = { state: "ready", received: f.size };
      } catch {}
      // A download that stopped with the program starts over.
      await fs.rm(path.join(dir, f.file + PART), { force: true });
    }
  }
  const ready = () => (loaded ??= load().catch(() => {}));

  async function readManifest(signal) {
    if (manifest) return manifest;
    const response = await fetch(base + MANIFEST_NAME, {
      signal,
      cache: "no-store",
    });
    if (!response.ok) throw Error(say("server", `HTTP ${response.status}`));
    manifest = parseManifest(await response.text());
    return manifest;
  }

  async function downloadFile(file, entry, signal) {
    const target = path.join(dir, file.file),
      part = target + PART;
    const state = (states[file.id] = { state: "downloading", received: 0 });
    changed();
    const response = await fetch(base + encodeURIComponent(entry.file), {
      signal,
      cache: "no-store",
    });
    if (!response.ok || !response.body)
      throw Error(say("server", `HTTP ${response.status}`));
    const hash = createHash("sha256"),
      out = createWriteStream(part),
      reader = response.body.getReader();
    let failed = null,
      wake = null;
    out.on("error", (error) => {
      failed ??= error;
      wake?.();
    });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        state.received += value.length;
        if (state.received > entry.size) throw Error(say("size", "size"));
        hash.update(value);
        if (failed) throw failed;
        if (!out.write(value))
          await new Promise((resolve) => {
            wake = resolve;
            out.once("drain", resolve);
          });
        if (failed) throw failed;
        changed(false);
      }
    } finally {
      await Promise.resolve(reader.cancel?.()).catch(() => {});
      await new Promise((resolve) => {
        if (failed || out.destroyed) return resolve();
        wake = resolve;
        out.end(resolve);
      });
    }
    if (failed) throw failed;
    const digest = hash.digest("hex");
    if (state.received !== entry.size || digest !== entry.sha256) {
      await fs.rm(part, { force: true });
      throw Error(say("mismatch", "checksum mismatch"));
    }
    await fs.rm(target, { force: true });
    await fs.rename(part, target);
    const stat = await fs.stat(target);
    record[file.file] = {
      sha256: digest,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
    await saveRecord();
    states[file.id] = { state: "ready", received: file.size };
    changed();
  }

  async function download(id) {
    await ready();
    const pack = packs.find((p) => p.id === id);
    if (!pack) throw Error(say("unknown", "unknown font"));
    if (running.has(id)) return status();
    const control = new AbortController();
    running.set(id, control);
    const todo = pack.files
      .map((fid) => files.find((f) => f.id === fid))
      .filter((f) => states[f.id].state !== "ready");
    try {
      for (const f of todo)
        states[f.id] = { state: "downloading", received: 0 };
      changed();
      await fs.mkdir(dir, { recursive: true });
      const list = await readManifest(control.signal);
      offline = false;
      for (const f of todo)
        await downloadFile(f, expectedEntry(list, f), control.signal);
    } catch (error) {
      const canceled = control.signal.aborted;
      if (!canceled && offlineError(error)) offline = true;
      for (const f of todo) {
        if (states[f.id].state === "ready") continue;
        await fs
          .rm(path.join(dir, f.file + PART), { force: true })
          .catch(() => {});
        states[f.id] = canceled
          ? { state: "absent", received: 0 }
          : {
              state: "failed",
              received: 0,
              error: offline
                ? say("offline", "offline")
                : error?.message || String(error),
            };
      }
      changed();
      if (!canceled) throw error;
    } finally {
      running.delete(id);
    }
    return status();
  }

  function cancel(id) {
    running.get(id)?.abort();
    return status();
  }

  async function remove(id) {
    await ready();
    const pack = packs.find((p) => p.id === id);
    if (!pack) throw Error(say("unknown", "unknown font"));
    running.get(id)?.abort();
    for (const fid of pack.files) {
      const f = files.find((x) => x.id === fid);
      await fs.rm(path.join(dir, f.file), { force: true });
      await fs.rm(path.join(dir, f.file + PART), { force: true });
      delete record[f.file];
      states[f.id] = { state: "absent", received: 0 };
    }
    await saveRecord();
    changed();
    return status();
  }

  return {
    ready,
    status: async () => (await ready(), status()),
    download,
    cancel,
    remove,
    // The path of a downloaded file by its file name, or null.
    path(name) {
      const f = files.find((x) => x.file === name);
      return f && states[f.id].state === "ready"
        ? path.join(dir, f.file)
        : null;
    },
  };
}
