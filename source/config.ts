import "dotenv/config";
import { AgentMode } from "./types.js";

export const APP_URL = process.env.APP_URL || "http://localhost:82/login";

export const PYTHON_AGENT_URL =
  process.env.PYTHON_AGENT_URL || "http://127.0.0.1:8000/run-task";

export const AGENT_MODE = (process.env.AGENT_MODE ||
  "playwright-hybrid") as AgentMode;

export const LLM_PROVIDER = (process.env.LLM_PROVIDER || "groq").toLowerCase();

export const STAGEHAND_MODEL =
  process.env.STAGEHAND_MODEL || "openai/gpt-oss-20b";

export const BROWSER_USE_MODEL =
  process.env.BROWSER_USE_MODEL || "openai/gpt-oss-20b";

export const HEADLESS = process.env.HEADLESS === "true";

export const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 2);

export const RUN_BROWSER_USE_ON_FAILURE =
  process.env.RUN_BROWSER_USE_ON_FAILURE === "true";

export const DEBUG_UI_OBSERVER =
  process.env.DEBUG_UI_OBSERVER === "true";

export const EXPECTED_TEXTS = (process.env.EXPECTED_TEXTS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function validateEnv() {
  if (LLM_PROVIDER === "groq" && !process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY fehlt in .env");
  }

  if (LLM_PROVIDER === "openrouter" && !process.env.OPENROUTER_API_KEY) {
    throw new Error("OPENROUTER_API_KEY fehlt in .env");
  }
}