import { Stagehand } from "@browserbasehq/stagehand";
import { HEADLESS } from "../config.js";
import { stagehandLlmClient } from "../llm.js";

export async function createStagehand() {
  const stagehand = new Stagehand({
    env: "LOCAL",
    llmClient: stagehandLlmClient,
    localBrowserLaunchOptions: {
      headless: HEADLESS,
    },
    verbose: 0,
    disablePino: true,
    selfHeal: false,
  });

  await stagehand.init();

  return stagehand;
}

export async function getActivePage(stagehand: Stagehand) {
  let page = stagehand.context.activePage();

  if (!page) {
    page = await stagehand.context.newPage();
  }

  return page;
}

export async function wait(page: any, ms: number) {
  if (page?.waitForTimeout) {
    await page.waitForTimeout(ms);
  } else {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}