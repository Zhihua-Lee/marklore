import { test, expect } from "@playwright/test";
import { installFolio } from "./fixtures.js";

function makeNotes(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `n-${i}`,
    name: `Note-${i}.md`,
    path: `C:/notes/Note-${i}.md`,
    version: "v1",
    text: `# Note ${i}\n\nContent ${i}.\n`,
  }));
}

async function boot(
  page,
  {
    incoming = [],
    restored = [],
    roots = [],
    recent = [],
    picked = [],
    pickRoot = null,
    folderFiles = {},
    settings = { sidebar: false, outline: false },
  } = {},
) {
  await installFolio(page);
  await page.addInitScript(
    ({
      incoming,
      restored,
      roots,
      recent,
      picked,
      pickRoot,
      folderFiles,
      settings,
    }) => {
      const allById = new Map(
        [...incoming, ...picked, ...Object.values(folderFiles).flat()].map(
          (f) => [f.id, f],
        ),
      );
      window.mock = {
        handlers: {},
        saveAsCalls: [],
        picked,
        pickRoot,
      };
      window.folio = folioTest.mock({
        ready: async () => ({
          incoming,
          restored,
          roots,
          settings,
        }),
        recentFiles: async () => recent,
        openRecent: async (p) =>
          [...allById.values()].find((f) => f.path === p) || {
            id: "recent-" + p,
            name: p.split("/").pop(),
            path: p,
            version: "v1",
            text: `# ${p.split("/").pop()}\n`,
          },
        pickFiles: async () => window.mock.picked,
        pickFolder: async () => window.mock.pickRoot,
        folderIndexText: async (id) => ({
          folder: roots.find((r) => r.id === id) ||
            Object.values(folderFiles)
              .flat()
              .find((f) => f.id === id) || {
              id,
              name: id,
              path: `C:/lib/${id}`,
            },
          text: null,
          items: folderFiles[id] || [],
        }),
        folderIndex: async () => null,
        list: async (id) => folderFiles[id] || [],
        openChild: async (folderId, name) =>
          (folderFiles[folderId] || []).find((c) => c.name === name) || null,
        saveAs: async (text, name, excludedIds, context) => {
          window.mock.saveAsCalls.push({ text, name, excludedIds, context });
          return {
            id: "saved-new",
            name: name || "未命名.md",
            path: `C:/notes/${name || "未命名.md"}`,
            version: "v1",
          };
        },
      });
    },
    {
      incoming,
      restored,
      roots,
      recent,
      picked,
      pickRoot,
      folderFiles,
      settings,
    },
  );
  await page.goto("/");
}

const tabNames = (page) =>
  page
    .locator("#tabs .tab-label")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));

test("0-tab start view keeps + and Ctrl+T as no-ops while Ctrl+N creates an untitled note", async ({
  page,
}) => {
  await boot(page);
  await expect(page.locator("#home")).toBeVisible();
  await expect(page.locator("#tabs .tab")).toHaveCount(0);
  await expect(page.locator(".modes")).toBeHidden();
  await expect(page.locator("#save")).toBeHidden();
  await expect(page.locator("#app-menu-toggle")).toBeHidden();

  await expect(page.locator("#new")).toHaveAttribute(
    "title",
    "新建标签页 Ctrl+T",
  );
  await page.locator("#new").click();
  await expect(page.locator("#tabs .tab")).toHaveCount(0);
  await page.keyboard.press("Control+t");
  await expect(page.locator("#tabs .tab")).toHaveCount(0);
  await page.keyboard.press("Control+w");
  await expect(page.locator("#home")).toBeVisible();

  await page.keyboard.press("Control+n");
  await expect(page.locator("#tabs .tab")).toHaveCount(1);
  await expect(page.locator(".cm-editor")).toBeVisible();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.type("hello");
  await expect(page.locator(".cm-content")).toContainText("hello");
});

test("start tab is a singleton with home icon, restricted menu, no preview, and no history entry", async ({
  page,
}) => {
  const [a, b] = makeNotes(2);
  await boot(page, { incoming: [a, b] });
  await expect(page.locator("#tabs .tab")).toHaveCount(2);

  await page.locator("#new").click();
  await expect(page.locator("#tabs .tab")).toHaveCount(3);
  const startTab = page.locator("#tabs .tab.start-tab");
  await expect(startTab).toHaveCount(1);
  await expect(startTab.locator(".tab-label")).toHaveAttribute(
    "aria-label",
    "起始页",
  );
  await expect(startTab.locator(".tab-icon svg")).toBeVisible();
  await expect(startTab).toHaveClass(/active/);
  await expect(page.locator("#home")).toBeVisible();
  await expect(page.locator(".modes")).toBeHidden();
  await expect(page.locator("#save")).toBeHidden();
  await expect(page.locator("#app-menu-toggle")).toBeHidden();

  // Singleton: pressing Ctrl+T or clicking + from another tab switches without duplicating.
  await page.getByRole("tab", { name: "Note-0.md", exact: true }).click();
  await page.keyboard.press("Control+t");
  await expect(page.locator("#tabs .tab.start-tab")).toHaveCount(1);
  await expect(startTab).toHaveClass(/active/);

  // Hovering start tab opens no preview card.
  await startTab.hover();
  await page.waitForTimeout(550);
  await expect(page.locator("#tab-preview")).toBeHidden();

  // Context menu has only 关闭, 关闭其他, 关闭右侧.
  await startTab.click({ button: "right" });
  const items = await page
    .locator("#context [role='menuitem']")
    .evaluateAll((els) => els.map((el) => el.textContent.trim()));
  expect(items).toEqual(["关闭", "关闭其他", "关闭右侧"]);
  await page.keyboard.press("Escape");

  // Navigation history skips the start tab: Note-0 -> Start -> Note-1 -> Alt+Left lands on Note-0.
  await page.getByRole("tab", { name: "Note-1.md", exact: true }).click();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(
    page.getByRole("tab", { name: "Note-0.md", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});

test("opening from start tab replaces in place, keeps open on Ctrl/middle-click, and deduplicates", async ({
  page,
}) => {
  const [a, b, c, d, e] = makeNotes(5);
  await boot(page, {
    incoming: [a, b],
    recent: [
      { name: c.name, path: c.path, folder: "C:/notes" },
      { name: d.name, path: d.path, folder: "C:/notes" },
      { name: a.name, path: a.path, folder: "C:/notes" },
    ],
    picked: [c, d],
    pickRoot: { id: "root-new", name: "NewLib", path: "C:/lib/NewLib" },
    roots: [{ id: "root-1", name: "Lib", path: "C:/lib/Lib" }],
    folderFiles: {
      "root-1": [
        {
          id: "sub-noindex",
          name: "SubNoIndex",
          path: "C:/lib/Lib/SubNoIndex",
          directory: true,
        },
        {
          id: e.id,
          name: e.name,
          path: e.path,
          directory: false,
        },
      ],
      "sub-noindex": [
        {
          id: "sub-note",
          name: "Inside.md",
          path: "C:/lib/Lib/SubNoIndex/Inside.md",
          directory: false,
          text: "# Inside\n",
        },
      ],
      "root-new": [],
    },
  });

  // Put Start tab in the middle: [Note-0, Start, Note-1]
  await page.keyboard.press("Control+t");
  const startLabel = page.getByRole("tab", { name: "起始页", exact: true });
  await startLabel.focus();
  await page.keyboard.press("Control+Shift+ArrowLeft");
  // Wait/check order is Note-0, Note-1, Start or move appropriately:
  // Start was at index 2; Control+Shift+ArrowLeft moves it to index 1.
  expect(await tabNames(page)).toEqual(["Note-0.md", "起始页", "Note-1.md"]);

  // Ctrl+click on recent note opens right after Start tab and keeps Start tab active.
  await page
    .locator("#recent-list button", { hasText: c.name })
    .click({ modifiers: ["Control"] });
  expect(await tabNames(page)).toEqual([
    "Note-0.md",
    "起始页",
    "Note-2.md",
    "Note-1.md",
  ]);
  await expect(startLabel).toHaveAttribute("aria-selected", "true");

  // Middle-click on recent note opens right after Start tab and keeps Start tab active.
  await page
    .locator("#recent-list button", { hasText: d.name })
    .click({ button: "middle" });
  expect(await tabNames(page)).toEqual([
    "Note-0.md",
    "起始页",
    "Note-3.md",
    "Note-2.md",
    "Note-1.md",
  ]);
  await expect(startLabel).toHaveAttribute("aria-selected", "true");

  // Plain click on already-open note switches to it and closes Start tab.
  await page.locator("#recent-list button", { hasText: a.name }).click();
  expect(await tabNames(page)).toEqual([
    "Note-0.md",
    "Note-3.md",
    "Note-2.md",
    "Note-1.md",
  ]);
  await expect(
    page.getByRole("tab", { name: "Note-0.md", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // Reopen Start tab, add folder refreshes Start page in place.
  await page.keyboard.press("Control+t");
  await page.locator("#start-folder").click();
  await expect(
    page.locator("#start-contents .ix-title", { hasText: "NewLib" }),
  ).toBeVisible();
  await expect(startLabel).toHaveAttribute("aria-selected", "true");

  // Clicking a folder without an index file opens generated folder view in place.
  await page
    .locator("#start-contents .ix-title", { hasText: "SubNoIndex" })
    .click();
  await expect(page.locator("#tabs .tab.start-tab")).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "SubNoIndex", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#content")).toContainText("Inside");

  // Reopen Start tab and Ctrl+O with multiple files: first replaces Start tab, rest open after it.
  await page.evaluate(() => {
    window.mock.picked = [
      {
        id: "p1",
        name: "Picked-1.md",
        path: "C:/notes/Picked-1.md",
        version: "v1",
        text: "# Picked 1\n",
      },
      {
        id: "p2",
        name: "Picked-2.md",
        path: "C:/notes/Picked-2.md",
        version: "v1",
        text: "# Picked 2\n",
      },
    ];
  });
  await page.keyboard.press("Control+t");
  const idxBefore = (await tabNames(page)).indexOf("起始页");
  await page.keyboard.press("Control+o");
  const after = await tabNames(page);
  expect(after[idxBefore]).toBe("Picked-1.md");
  expect(after[idxBefore + 1]).toBe("Picked-2.md");
  expect(after).not.toContain("起始页");
});

test("100-tab cap excludes start tab, closing last note collapses start tab, and session skips it", async ({
  page,
}) => {
  const notes = makeNotes(100);
  await boot(page, {
    incoming: notes,
    recent: [
      { name: "Extra.md", path: "C:/notes/Extra.md", folder: "C:/notes" },
    ],
  });
  await expect(page.locator("#tabs .tab")).toHaveCount(100);

  // Opening Start tab works at 100 note tabs (101st tab in strip).
  await page.locator("#new").click();
  await expect(page.locator("#tabs .tab")).toHaveCount(101);
  await expect(page.locator("#tabs .tab.start-tab")).toHaveCount(1);

  // Session persists only the 100 note tabs (start tab excluded).
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.tabs?.length))
    .toBe(100);
  expect(
    await page.evaluate(() =>
      window.mock.session.tabs.some((t) => t.name === "起始页"),
    ),
  ).toBe(false);

  // Opening an unopened 101st note shows the cap toast and keeps Start tab open.
  await page.locator("#recent-list button", { hasText: "Extra.md" }).click();
  await expect(page.locator("#toast")).toContainText(
    "最多同时打开 100 个标签页",
  );
  await expect(page.locator("#tabs .tab.start-tab")).toHaveCount(1);

  // Closing other tabs from Start tab collapses back to 0-tab start view.
  await page.locator("#tabs .tab.start-tab").click({ button: "right" });
  await page.getByRole("menuitem", { name: "关闭其他", exact: true }).click();
  await expect(page.locator("#tabs .tab")).toHaveCount(0);
  await expect(page.locator("#home")).toBeVisible();
});

test("empty untouched untitled note is omitted from session while dirty draft is kept and Save As sends context", async ({
  page,
}) => {
  await boot(page, {
    roots: [{ id: "root-1", name: "Lib", path: "C:/lib/Lib" }],
  });
  await page.keyboard.press("Control+n");
  await expect(page.locator("#tabs .tab")).toHaveCount(1);

  // Empty untouched untitled note is omitted from session.
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.tabs?.length))
    .toBe(0);

  // Typing makes it dirty, so session keeps it and Save As passes rootId context.
  await page.keyboard.type("Unsaved draft");
  await expect
    .poll(() => page.evaluate(() => window.mock.session?.tabs?.length))
    .toBe(1);
  await page.keyboard.press("Control+s");
  await expect
    .poll(() => page.evaluate(() => window.mock.saveAsCalls.length))
    .toBe(1);
  expect(await page.evaluate(() => window.mock.saveAsCalls[0].context)).toEqual(
    {
      fileId: null,
      rootId: "root-1",
    },
  );
});
