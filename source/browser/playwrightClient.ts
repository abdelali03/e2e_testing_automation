import { chromium, Page, Browser } from "playwright";
import { APP_URL, HEADLESS } from "../config.js";

export async function createPlaywrightBrowser() {
  const browser = await chromium.launch({
    headless: HEADLESS,
    slowMo: HEADLESS ? 0 : 80,
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });

  const page = await context.newPage();

  await page.goto(APP_URL, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });

  return { browser, page };
}

export async function safeClose(browser: Browser | null) {
  if (!browser) return;

  try {
    await browser.close();
  } catch {
    // ignore
  }
}

export async function wait(page: Page, ms: number) {
  await page.waitForTimeout(ms);
}