import fs from "fs/promises";
import path from "path";
import { CachedSelector, TestStep } from "../types.js";

const CACHE_DIR = ".cache";
const CACHE_FILE = path.join(CACHE_DIR, "selectors-v2.json");

function normalize(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function makeKey(url: string, step: TestStep) {
  const cleanUrl = url.split("?")[0].replace(/\/$/, "");
  return `${cleanUrl}::${normalize(step.instruction)}`;
}

async function readCache(): Promise<Record<string, CachedSelector>> {
  try {
    const raw = await fs.readFile(CACHE_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function writeCache(cache: Record<string, CachedSelector>) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(CACHE_FILE, JSON.stringify(cache, null, 2), "utf-8");
}

export async function getCachedSelector(url: string, step: TestStep) {
  const cache = await readCache();
  const key = makeKey(url, step);
  const entry = cache[key];

  if (!entry) return null;
  if (entry.failureCount >= 3 && entry.failureCount > entry.successCount) return null;

  return entry;
}

export async function saveSuccessfulSelector(
  url: string,
  step: TestStep,
  selector: string,
  method: string,
  value?: string
) {
  const cache = await readCache();
  const key = makeKey(url, step);
  const now = new Date().toISOString();
  const old = cache[key];

  cache[key] = {
    key,
    urlPattern: url.split("?")[0],
    stepText: step.instruction,
    selector,
    method,
    value,
    successCount: old ? old.successCount + 1 : 1,
    failureCount: old ? old.failureCount : 0,
    createdAt: old ? old.createdAt : now,
    lastUsedAt: now,
  };

  await writeCache(cache);
}

export async function markCachedSelectorFailed(url: string, step: TestStep) {
  const cache = await readCache();
  const key = makeKey(url, step);

  if (!cache[key]) return;

  cache[key].failureCount++;
  cache[key].lastUsedAt = new Date().toISOString();

  await writeCache(cache);
}