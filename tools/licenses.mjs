import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
const root = process.cwd(),
  seen = new Set(),
  sections = [];
// Dependencies only a package's command-line tool uses; the app bundles none
// of their code (ondine: the app imports its compiler, not its CLI).
const cliOnly = { ondine: ["incur"] };
async function visit(name, from) {
  const require = createRequire(path.join(from, "package.json"));
  let folder, pkg;
  for (const candidate of require.resolve.paths(name) || []) {
    try {
      const real = await fs.realpath(path.join(candidate, name)),
        parsed = JSON.parse(
          await fs.readFile(path.join(real, "package.json"), "utf8"),
        );
      if (parsed.name === name) {
        folder = real;
        pkg = parsed;
        break;
      }
    } catch {}
  }
  if (!pkg) throw Error("Cannot locate " + name);
  const key = pkg.name + "@" + pkg.version;
  if (seen.has(key)) return;
  seen.add(key);
  const names = (await fs.readdir(folder))
    .filter((f) => /^(license|licence|copying|notice)([-.]|$)/i.test(f))
    .sort();
  if (!names.length) throw Error("License text missing for " + key);
  const texts = await Promise.all(
    names.map((f) => fs.readFile(path.join(folder, f), "utf8")),
  );
  sections.push(
    `${key}\nDeclared license: ${pkg.license}\n${texts.join("\n\n")}`,
  );
  for (const dep of Object.keys(pkg.dependencies || {}))
    if (!cliOnly[pkg.name]?.includes(dep)) await visit(dep, folder);
}
const pkg = JSON.parse(await fs.readFile("package.json", "utf8"));
for (const name of Object.keys(pkg.dependencies)) await visit(name, root);
// Sort by package@version so regeneration is byte-stable (CI diffs this file).
sections.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
// The reading faces the app downloads on request (desktop/font-catalog.mjs),
// from the manifest of their release and its licence files.
const fontsDir = path.join(root, "tools", "fonts-v1");
const fontManifest = JSON.parse(
  await fs.readFile(path.join(fontsDir, "fonts.json"), "utf8"),
);
const fontSections = [];
for (const font of fontManifest.fonts) {
  const licence = (
    await fs.readFile(path.join(fontsDir, font.licenceFile), "utf8")
  ).replace(/\r\n/g, "\n");
  fontSections.push(
    `${font.name} ${font.version} (${font.file})\nDeclared license: ${font.licence}\nSource: ${font.upstream}\n${licence.trim()}`,
  );
}
await fs.writeFile(
  "THIRD-PARTY-NOTICES.txt",
  "Marklore — bundled application dependencies\nElectron/Chromium runtime licenses are also supplied beside the executable.\n\n" +
    sections.join("\n\n" + "=".repeat(78) + "\n\n") +
    `\n\n${"=".repeat(78)}\n\nMarklore — reading fonts downloaded on request (release ${fontManifest.tag} of ${fontManifest.repo})\nThese files are not part of the program; Marklore downloads them when a font that uses them is chosen.\n\n` +
    fontSections.join("\n\n" + "=".repeat(78) + "\n\n") +
    "\n",
);
console.log(
  `Collected license texts for ${sections.length} runtime packages and ${fontSections.length} downloadable fonts.`,
);
