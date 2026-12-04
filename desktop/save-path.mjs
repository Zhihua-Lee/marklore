import path from "node:path";

export function defaultSavePath(
  name,
  { filePath = null, rootPath = null } = {},
  pathMod = path,
) {
  const base = pathMod.basename(String(name || "Untitled.md"));
  const dir = filePath ? pathMod.dirname(filePath) : rootPath || null;
  return dir ? pathMod.join(dir, base) : base;
}
