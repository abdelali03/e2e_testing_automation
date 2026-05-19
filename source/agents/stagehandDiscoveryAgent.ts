import { Stagehand, CustomOpenAIClient } from "@browserbasehq/stagehand";
import OpenAI from "openai";
import { HEADLESS, LLM_MODEL, LLM_PROVIDER } from "../config.js";
import { ClassifiedStep } from "../types.js";

function getClient() {
  if (LLM_PROVIDER === "groq") {
    return new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: "https://api.groq.com/openai/v1",
    });
  }

  return new OpenAI({
    apiKey: process.env.OPENROUTER_API_KEY,
    baseURL: "https://openrouter.ai/api/v1",
  });
}

export async function discoverWithStagehand(classified: ClassifiedStep, url: string) {
  const client = getClient();

  const llmClient = new CustomOpenAIClient({
    modelName: LLM_MODEL,
    client,
  });

  const stagehand = new Stagehand({
    env: "LOCAL",
    llmClient,
    localBrowserLaunchOptions: {
      headless: HEADLESS,
    },
    verbose: 0,
    disablePino: true,
    selfHeal: false,
  });

  try {
    await stagehand.init();

    const page = stagehand.context.activePage() || (await stagehand.context.newPage());

    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });

    const actions = await stagehand.observe(
      `
Find the best actionable element for this test step:
${classified.step}

Target label:
${classified.targetLabel}

Target value:
${classified.targetValue || "none"}

Return only concrete visible UI actions.
`,
      {
        timeout: 30000,
        serverCache: false,
      }
    );

    const first: any = Array.isArray(actions) ? actions[0] : null;

    if (!first?.selector) {
      return null;
    }

    return {
      selector: first.selector,
      method: first.method || "click",
      description: first.description || "stagehand discovered selector",
    };
  } finally {
    await stagehand.close().catch(() => {});
  }
}