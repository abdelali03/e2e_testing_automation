import OpenAI from "openai";
import { LLM_MODEL, LLM_PROVIDER } from "./config.js";

export function getLLMClient() {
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

export const llmClient = getLLMClient();

export async function askJson<T>(prompt: string): Promise<T> {
  const res = await llmClient.chat.completions.create({
    model: LLM_MODEL,
    temperature: 0.1,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You are a strict browser test automation classifier. Return only valid JSON.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
  });

  const text = res.choices[0]?.message?.content;

  if (!text) {
    throw new Error("LLM returned empty response");
  }

  return JSON.parse(text) as T;
}