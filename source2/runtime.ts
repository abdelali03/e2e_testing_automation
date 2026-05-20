import { chromium, Browser, BrowserContext, Page } from "playwright";
import { Stagehand } from "@browserbasehq/stagehand";
import { APP_URL, HEADLESS, STAGEHAND_MODEL, USE_STAGEHAND } from "./config.js";

export type Runtime = {
  stagehand: any | null;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  close: () => Promise<void>;
};

export async function createRuntime(): Promise<Runtime> {
  if (USE_STAGEHAND) {
    try {
      console.log("🧠 Starting Stagehand-owned browser...");

      const stagehand = new Stagehand({
        env: "LOCAL",
        model: STAGEHAND_MODEL,
        localBrowserLaunchOptions: {
          headless: HEADLESS
        }
      } as any);

      await stagehand.init();

      const browser = await chromium.connectOverCDP({
        wsEndpoint: stagehand.connectURL()
      });

      const context = browser.contexts()[0];
      const page = context.pages()[0] || (await context.newPage());

      await page.goto(APP_URL);
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});

      return {
        stagehand,
        browser,
        context,
        page,
        close: async () => {
          await browser.close().catch(() => {});
          await stagehand.close().catch(() => {});
        }
      };
    } catch (err) {
      console.warn("⚠️ Stagehand runtime failed. Falling back to Playwright only.");
      console.warn(err instanceof Error ? err.message : String(err));
    }
  }

  console.log("🎭 Starting Playwright-only browser...");

  const browser = await chromium.launch({
    headless: HEADLESS
  });

  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(APP_URL);
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});

  return {
    stagehand: null,
    browser,
    context,
    page,
    close: async () => {
      await browser.close().catch(() => {});
    }
  };
}