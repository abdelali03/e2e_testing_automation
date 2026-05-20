import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import { CustomOpenAIClient } from "@browserbasehq/stagehand";
import { LLM_MODEL, LLM_PROVIDER } from "./config.js";

// 1. Initialisierung der verschiedenen Clients je nach Provider
export function getLLMClient() {
  if (LLM_PROVIDER === "groq") {
    return new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: "https://api.groq.com/openai/v1",
    });
  }

  // Ermöglicht weiterhin OpenRouter als Standard/Fallback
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

// Google Client Instanz (wird nur verwendet, wenn LLM_PROVIDER === "google")
export const googleAiClient = LLM_PROVIDER === "google" 
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) 
  : null;

// 2. Stagehand-Kompatibilität sichern
export const stagehandLlmClient = new CustomOpenAIClient({
  modelName: LLM_MODEL,
  client: llmClient,
});

// 3. Universelle, strukturierte JSON-Abfragefunktion
export async function askJson<T>(prompt: string): Promise<T> {
  // --- PFAD A: Nativer Google Gemini API Aufruf ---
  if (LLM_PROVIDER === "google" && googleAiClient) {
    const response = await googleAiClient.models.generateContent({
      model: LLM_MODEL,
      contents: prompt,
      config: {
        temperature: 0.1,
        // Zwingt Gemini, strukturiertes, valides JSON zurückzugeben
        responseMimeType: "application/json", 
      }
    });

    const text = response.text;
    if (!text) {
      throw new Error("Google Gemini API returned empty response");
    }
    return JSON.parse(text) as T;
  }

  // --- PFAD B: Klassischer OpenAI / Groq / OpenRouter Aufruf ---
  const res = await llmClient.chat.completions.create({
    model: LLM_MODEL,
    temperature: 0.1,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: "You are a strict browser automation agent. Return only valid JSON.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
  });

  const text = res.choices[0]?.message?.content;
  if (!text) {
    throw new Error("OpenAI-compatible LLM returned empty response");
  }

  return JSON.parse(text) as T;
}