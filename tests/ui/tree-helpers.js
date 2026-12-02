import { expect } from "@playwright/test";

// Opens every closed "未列入目录" group shown in the tree, after the first
// one has rendered (folders fill in after their first listing).
export async function openUnlisted(page) {
  const toggles = page.locator("#tree .tree-unlisted");
  await expect(toggles.first()).toBeVisible();
  const closed = page.locator('#tree .tree-unlisted[aria-expanded="false"]');
  for (let n = 0; n < 50 && (await closed.count()); n++)
    await closed.first().click();
}
