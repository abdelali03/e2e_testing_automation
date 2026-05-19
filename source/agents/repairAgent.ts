import { Stagehand } from "@browserbasehq/stagehand";
import { CachedSelector, StagehandAction } from "../types.js";

async function typeIntoLocator(locator: any, value: string) {
  const target = locator.first();

  await target.scrollIntoViewIfNeeded?.().catch(() => {});
  await target.click({ timeout: 3000 });

  try {
    await target.fill(value, { timeout: 2500 });
  } catch {
    await target.press(process.platform === "darwin" ? "Meta+A" : "Control+A").catch(() => {});
    await target.press("Backspace").catch(() => {});
    await target.type(value, { delay: 30 });
  }

  await target.press("Tab").catch(() => {});
}

export async function executeCachedSelector(
  stagehand: Stagehand,
  cached: CachedSelector
) {
  const page = stagehand.context.activePage();
  if (!page) throw new Error("No active page");

  const locator = page.locator(cached.selector);

  const method = cached.method || "click";

  if (method === "fill" || method === "type") {
    if (!cached.value) {
      throw new Error("Cached selector has no value for fill/type");
    }

    await typeIntoLocator(locator, cached.value);

    return {
      selector: cached.selector,
      description: cached.description || "cached selector",
      method,
      arguments: [cached.value],
    } satisfies StagehandAction;
  }

  await locator.first().scrollIntoViewIfNeeded?.().catch(() => {});
  await locator.first().click({ timeout: 3000 });

  return {
    selector: cached.selector,
    description: cached.description || "cached selector",
    method: "click",
    arguments: [],
  } satisfies StagehandAction;
}