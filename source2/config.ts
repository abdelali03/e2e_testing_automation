import "dotenv/config";

export const APP_URL = process.env.APP_URL || "http://localhost:82/login";

export const USE_STAGEHAND =
  String(process.env.USE_STAGEHAND || "true").toLowerCase() === "true";

export const USE_STAGEHAND_DISCOVERY =
  String(process.env.USE_STAGEHAND_DISCOVERY || "true").toLowerCase() === "true";

export const STAGEHAND_MODEL =
  process.env.STAGEHAND_MODEL ||
  process.env.LLM_MODEL ||
  "openai/gpt-oss-20b";

export const HEADLESS =
  String(process.env.HEADLESS || "false").toLowerCase() === "true";

export const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 2);

export const DEBUG_UI_MODEL =
  String(process.env.DEBUG_UI_MODEL || "true").toLowerCase() === "true";

export const EXPECTED_TEXTS = String(process.env.EXPECTED_TEXTS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function validateEnv() {
  const provider = String(process.env.LLM_PROVIDER || "").trim();

  if (provider === "grok") {
    console.warn(
      "⚠️ LLM_PROVIDER is set to 'grok'. If you mean Groq, use LLM_PROVIDER=groq."
    );
  }

  if (!APP_URL) {
    throw new Error("APP_URL is missing.");
  }
}