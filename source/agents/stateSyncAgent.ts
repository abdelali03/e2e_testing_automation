import { Page } from "playwright";
import { ClassifiedStep, UiSnapshot } from "../types.js";
import { observeUi } from "./uiObserverAgent.js";

export type StateChangeResult = {
  stable: boolean;
  changed: boolean;
  urlChanged: boolean;
  textChanged: boolean;
  beforeUrl: string;
  afterUrl: string;
  beforeTextHash: string;
  afterTextHash: string;
  afterSnapshot: UiSnapshot;
  reason: string;
};

function normalize(text: string) {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function simpleHash(text: string) {
  let hash = 0;
  const normalized = normalize(text);

  for (let i = 0; i < normalized.length; i++) {
    hash = (hash << 5) - hash + normalized.charCodeAt(i);
    hash |= 0;
  }

  return String(hash);
}

async function getBodyHash(page: Page) {
  const bodyText = await page.locator("body").innerText().catch(() => "");
  return simpleHash(bodyText);
}

async function waitForDomToSettle(page: Page, timeoutMs = 6000) {
  const start = Date.now();

  let lastHash = await getBodyHash(page);
  let stableCount = 0;

  while (Date.now() - start < timeoutMs) {
    await page.waitForTimeout(300);

    const currentHash = await getBodyHash(page);

    if (currentHash === lastHash) {
      stableCount++;
    } else {
      stableCount = 0;
      lastHash = currentHash;
    }

    if (stableCount >= 2) {
      return true;
    }
  }

  return false;
}

async function waitForNetworkAndRender(page: Page) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});
  await waitForDomToSettle(page, 5000);
}

function stepLikelyChangesPage(classified: ClassifiedStep) {
  if (classified.type === "click") return true;
  if (classified.type === "navigation") return true;
  if (classified.type === "dropdown") return true;
  if (classified.type === "dialog") return true;
  if (classified.type === "file-upload") return true;
  if (classified.type === "table") return true;

  const step = normalize(classified.step);

  return (
    step.includes("submit") ||
    step.includes("save") ||
    step.includes("speichern") ||
    step.includes("erstellen") ||
    step.includes("anmelden") ||
    step.includes("login") ||
    step.includes("öffnen") ||
    step.includes("open") ||
    step.includes("navigate") ||
    step.includes("wechsel") ||
    step.includes("zurück") ||
    step.includes("next") ||
    step.includes("weiter")
  );
}

export async function synchronizeAfterAction(
  page: Page,
  classified: ClassifiedStep,
  beforeSnapshot: UiSnapshot
): Promise<StateChangeResult> {
  const beforeUrl = beforeSnapshot.url;
  const beforeTextHash = simpleHash(beforeSnapshot.visibleTextPreview);

  await waitForNetworkAndRender(page);

  /*
    Generischer Extra-Wait:
    Wenn die Aktion wahrscheinlich UI/Route verändert, warten wir etwas länger,
    bis sich URL oder Body stabilisiert hat.
  */
  if (stepLikelyChangesPage(classified)) {
    const start = Date.now();

    let lastUrl = page.url();
    let lastHash = await getBodyHash(page);
    let stableRounds = 0;

    while (Date.now() - start < 8000) {
      await page.waitForTimeout(400);

      const currentUrl = page.url();
      const currentHash = await getBodyHash(page);

      const urlStable = currentUrl === lastUrl;
      const bodyStable = currentHash === lastHash;

      if (urlStable && bodyStable) {
        stableRounds++;
      } else {
        stableRounds = 0;
      }

      lastUrl = currentUrl;
      lastHash = currentHash;

      if (stableRounds >= 2) break;
    }
  }

  const afterSnapshot = await observeUi(page);
  const afterUrl = afterSnapshot.url;
  const afterTextHash = simpleHash(afterSnapshot.visibleTextPreview);

  const urlChanged = beforeUrl !== afterUrl;
  const textChanged = beforeTextHash !== afterTextHash;
  const changed = urlChanged || textChanged;

  return {
    stable: true,
    changed,
    urlChanged,
    textChanged,
    beforeUrl,
    afterUrl,
    beforeTextHash,
    afterTextHash,
    afterSnapshot,
    reason: changed
      ? "State changed and stabilized after action"
      : "State stabilized but no visible/url change detected",
  };
}