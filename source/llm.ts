import OpenAI from "openai";
import { CustomOpenAIClient } from "@browserbasehq/stagehand";
import { LLM_PROVIDER, STAGEHAND_MODEL } from "./config.js";

export function getOpenAICompatibleClient() {
  if (LLM_PROVIDER === "groq") {
    return new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: "https://api.groq.com/openai/v1",
    });
  }

  return new OpenAI({
    apiKey: process.env.OPENROUTER_API_KEY,
    baseURL: "https://openrouter.ai/api/v1",
    defaultHeaders: {
      "HTTP-Referer": "http://localhost:82",
      "X-OpenRouter-Title": "Bachelor Thesis Multi-Agent E2E System",
    },
  });
}

export const openaiClient = getOpenAICompatibleClient();

export const stagehandLlmClient = new CustomOpenAIClient({
  modelName: STAGEHAND_MODEL,
  client: openaiClient,
});