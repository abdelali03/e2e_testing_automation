import "dotenv/config";
import fs from "fs/promises";
import OpenAI from "openai";
import axios from "axios";
import { Stagehand, CustomOpenAIClient } from "@browserbasehq/stagehand";

type Strategy =
  | "stagehand"
  | "navigation-tool"
  | "locator-tool"
  | "dom-tool"
  | "browser-use-full-task";

type AgentMode =
  | "stagehand-only"
  | "hybrid"
  | "browser-use-only"
  | "compare";

type ToolType =
  | "navigation"
  | "date"
  | "time"
  | "table-description"
  | null;

type TestStep = {
  id: number;
  instruction: string;
};

type StagehandAction = {
  selector: string;
  description: string;
  method?: string;
  arguments?: string[];
};

type ActionLog = {
  stepId: number;
  step: string;
  attempt: number;
  strategy: Strategy;
  observedActions: StagehandAction[];
  chosenAction?: StagehandAction;
  success: boolean;
  error?: string;
};

const APP_URL = process.env.APP_URL || "http://localhost:82/login";
const PYTHON_AGENT_URL =
  process.env.PYTHON_AGENT_URL || "http://127.0.0.1:8000/run-task";

const AGENT_MODE = (process.env.AGENT_MODE || "hybrid") as AgentMode;
const LLM_PROVIDER = (process.env.LLM_PROVIDER || "openrouter").toLowerCase();
const STAGEHAND_MODEL =
  process.env.STAGEHAND_MODEL ||
  process.env.MODEL_NAME ||
  "google/gemma-4-26b-a4b-it";

const BROWSER_USE_MODEL =
  process.env.BROWSER_USE_MODEL || "google/gemini-2.5-flash";

const HEADLESS = process.env.HEADLESS === "true";
const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 3);

if (LLM_PROVIDER === "groq") {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY fehlt in .env");
  }
} else {
  if (!process.env.OPENROUTER_API_KEY) {
    throw new Error("OPENROUTER_API_KEY fehlt in .env");
  }
}

function getLLMClient() {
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
      "X-OpenRouter-Title": "Bachelor Thesis Hybrid Agent System",
    },
  });
}

const client = getLLMClient();

const llmClient = new CustomOpenAIClient({
  modelName: STAGEHAND_MODEL,
  client,
});


const steps: TestStep[] = [
  { id: 11, instruction: "Fill the username or email field with aelamine@conet.de" },
  { id: 12, instruction: "Fill the login password field with 12345678" },
  { id: 13, instruction: "Click the ANMELDEN login button" },
  { id: 14, instruction: "Click the day 01.05.2026 in the table" },
  { id: 15, instruction: "click the plus button to add new row" },
   { id: 16, instruction: "Set Start time to 09:00" },
  { id: 17, instruction: "Set Ende time to 10:00" },
  { id: 18, instruction: "Fill the Kurzbeschreibung field with terminbeschreibung" },
  { id: 20, instruction: "Click the Prüfen und speichern" },
];

const browserUseFullTask = `
Open the application and complete this full workflow:

1. Go to the login page.
2. Login with username or email test@conet.de and password Passwort123.
3. Navigate to Termine.
6. Set Start time to 09:00.
7. Set Ende time to 10:00.
8. Set date to 19.05.2026.
9. Click the Termin erstellen button.
10. Verify that the success message appears or the appointment was created.
`;

const report = {
  scenarioName: "Robust Hybrid Multi-Agent E2E System",
  mode: AGENT_MODE,
  provider: LLM_PROVIDER,
  stagehandModel: STAGEHAND_MODEL,
  browserUseModel: BROWSER_USE_MODEL,
  appUrl: APP_URL,
  success: false,
  totalSteps: steps.length,
  completedSteps: 0,
  failedSteps: 0,
  retryCount: 0,
  fallbackCount: 0,
  durationMs: 0,
  validation: null as null | Record<string, unknown>,
  browserUseResult: null as null | Record<string, unknown>,
  actions: [] as ActionLog[],
  errors: [] as Array<Record<string, unknown>>,
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function wait(page: any, ms: number) {
  if (page?.waitForTimeout) {
    await page.waitForTimeout(ms);
  } else {
    await sleep(ms);
  }
}

function normalize(text: string) {
  return text.toLowerCase().trim();
}

function extractTime(text: string) {
  const full = text.match(/(\d{1,2})[:.](\d{2})/);
  if (full) {
    return {
      hour: full[1].padStart(2, "0"),
      minute: full[2].padStart(2, "0"),
      full: `${full[1].padStart(2, "0")}:${full[2].padStart(2, "0")}`,
    };
  }

  const hour = text.match(/\b(?:hour|stunde)\s*(?:to|auf)?\s*(\d{1,2})\b/i);
  const minute = text.match(/\b(?:minute|minuten)\s*(?:to|auf)?\s*(\d{1,2})\b/i);

  if (hour || minute) {
    return {
      hour: hour?.[1]?.padStart(2, "0") || "",
      minute: minute?.[1]?.padStart(2, "0") || "",
      full: `${hour?.[1]?.padStart(2, "0") || ""}:${minute?.[1]?.padStart(2, "0") || ""}`,
    };
  }

  return null;
}

function extractDate(text: string) {
  const german = text.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (german) {
    return {
      display: `${german[1].padStart(2, "0")}.${german[2].padStart(2, "0")}.${german[3]}`,
      iso: `${german[3]}-${german[2].padStart(2, "0")}-${german[1].padStart(2, "0")}`,
    };
  }

  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return {
      display: `${iso[3]}.${iso[2]}.${iso[1]}`,
      iso: `${iso[1]}-${iso[2]}-${iso[3]}`,
    };
  }

  return null;
}

function extractValue(text: string) {
  const quoted = text.match(/["']([^"']+)["']/);
  if (quoted) return quoted[1];

  const withMatch = text.match(/\bwith\s+(.+)$/i);
  if (withMatch) return withMatch[1].trim();

  const mitMatch = text.match(/\bmit\s+(.+)$/i);
  if (mitMatch) return mitMatch[1].trim();

  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (email) return email[0];

  return null;
}

function buildObserveInstruction(step: TestStep, failedAttempts: string[]) {
  return `
Find the best visible actionable UI element for this E2E step:

${step.instruction}

Failed attempts:
${failedAttempts.length ? failedAttempts.join("\n") : "none"}

Rules:
- Return only visible actionable elements.
- For normal input or textarea, use fill.
- For buttons, links, table cells, dropdowns, and navigation, use click.
- For custom time pickers, spinbuttons, spans, divs, or editable table cells, prefer click or type instead of fill.
- If the target is an editable table cell, click the cell first.
- Do not invent elements.
`;
}

function pickBestAction(step: TestStep, actions: StagehandAction[]) {
  if (!actions.length) {
    throw new Error("Stagehand observe returned no actions");
  }

  const stepText = normalize(step.instruction);
  const words = stepText
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((w) => w.length > 3);

  let bestAction = actions[0];
  let maxScore = -999;

  for (const action of actions) {
    const description = normalize(action.description || "");
    const selector = normalize(action.selector || "");
    const method = normalize(action.method || "");

    let score = 0;

    for (const word of words) {
      if (description.includes(word)) score += 2;
    }

    if (stepText.includes("junior")) {
      if (description.includes("junior")) score += 20;
    }

    if (stepText.includes("registrieren")) {
      if (description.includes("registrieren")) score += 12;
    }

    if (stepText.includes("anmelden") || stepText.includes("login")) {
      if (description.includes("anmelden") || description.includes("login")) score += 12;
    }

    if (stepText.includes("termine")) {
      if (description.includes("termine")) score += 10;
    }

    if (stepText.includes("beschreibung") || stepText.includes("description")) {
      if (description.includes("beschreibung") || description.includes("description")) score += 10;
      if (method === "click" || method === "type" || method === "fill") score += 3;
    }

    if (stepText.includes("start") || stepText.includes("startzeit")) {
      if (description.includes("start")) score += 10;
    }

    if (stepText.includes("end") || stepText.includes("ende") || stepText.includes("endzeit")) {
      if (description.includes("end") || description.includes("ende") || description.includes("endzeit")) score += 10;
    }

    if (stepText.includes("prüfen") || stepText.includes("speichern") || stepText.includes("save")) {
      if (description.includes("prüfen") || description.includes("speichern") || description.includes("save")) {
        score += 15;
      }
    }

    if (method === "fill" && !selector.includes("input") && !selector.includes("textarea")) {
      score -= 5;
    }

    if (score > maxScore) {
      maxScore = score;
      bestAction = action;
    }
  }

  return bestAction;
}

async function getActivePage(stagehand: Stagehand) {
  const page = stagehand.context.activePage();
  if (!page) throw new Error("No active page");
  return page;
}

async function getLocator(page: any, selector: string) {
  return page.locator(selector);
}

async function locatorExists(locator: any) {
  const count = await locator.count().catch(() => 0);
  return count > 0;
}

async function clickLocator(locator: any) {
  const target = locator.first();
  await target.scrollIntoViewIfNeeded?.().catch(() => {});
  await target.click({ timeout: 3000 });
}

async function typeIntoLocator(locator: any, value: string) {
  const target = locator.first();
  await target.scrollIntoViewIfNeeded?.().catch(() => {});
  await target.click({ timeout: 3000 });

  try {
    await target.fill(value, { timeout: 2500 });
  } catch {
    await target.press(process.platform === "darwin" ? "Meta+A" : "Control+A").catch(() => {});
    await target.press("Backspace").catch(() => {});
    await target.type(value, { delay: 30 });
  }

  await target.press("Tab").catch(() => {});
}

async function typeIntoSelector(page: any, selector: string, value: string) {
  const locator = await getLocator(page, selector);
  if (!(await locatorExists(locator))) return false;

  try {
    await typeIntoLocator(locator, value);
    await wait(page, 200);
    return true;
  } catch {
    return false;
  }
}

function classifyStep(step: TestStep): ToolType {
  const text = normalize(step.instruction);

  if (text.startsWith("navigate") || text.includes("navigate to")) {
    return "navigation";
  }

  if (text.includes("date") || text.includes("datum")) {
    return "date";
  }

  if (
    text.includes("time") ||
    text.includes("zeit") ||
    text.includes("startzeit") ||
    text.includes("endzeit") ||
    /\d{1,2}[:.]\d{2}/.test(text)
  ) {
    return "time";
  }

  const isTableDescription =
    (text.includes("beschreibung") || text.includes("description")) &&
    (
      text.includes("new row") ||
      text.includes("row") ||
      text.includes("cell") ||
      text.includes("table") ||
      text.includes("zeile") ||
      text.includes("zelle")
    );

  if (isTableDescription) {
    return "table-description";
  }

  return null;
}

async function navigateTool(stagehand: Stagehand, step: TestStep) {
  const page = await getActivePage(stagehand);

  const urlMatch = step.instruction.match(/https?:\/\/[^\s]+/i);
  let targetUrl = urlMatch?.[0];

  if (!targetUrl && normalize(step.instruction).includes("login")) {
    targetUrl = APP_URL;
  }

  if (!targetUrl) return null;

  console.log(`🎯 [Navigation Tool]: ${targetUrl}`);

  await page.goto(targetUrl, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });

  await wait(page, 500);

  return {
    strategy: "navigation-tool" as Strategy,
    action: {
      selector: "navigation-tool",
      description: `Navigate to ${targetUrl}`,
      method: "navigate",
      arguments: [targetUrl],
    } as StagehandAction,
  };
}

async function setDateTool(stagehand: Stagehand, step: TestStep) {
  const page = await getActivePage(stagehand);
  const date = extractDate(step.instruction);
  if (!date) return null;

  console.log(`🎯 [DOM Tool]: Datum setzen ${date.display}`);

  const ok = await page.evaluate(({ iso, display }) => {
    const inputs = Array.from(document.querySelectorAll("input")) as HTMLInputElement[];

    let best: HTMLInputElement | null = null;
    let bestScore = -1;

    for (const input of inputs) {
      const ctx = [
        input.type,
        input.id,
        input.name,
        input.placeholder,
        input.getAttribute("aria-label"),
        input.parentElement?.innerText,
        input.parentElement?.parentElement?.innerText,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      let score = 0;
      if (input.type === "date") score += 20;
      if (ctx.includes("date")) score += 8;
      if (ctx.includes("datum")) score += 8;

      if (score > bestScore) {
        bestScore = score;
        best = input;
      }
    }

    if (!best || bestScore <= 0) return false;

    const value = best.type === "date" ? iso : display;
    best.focus();

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(best, value);
    else best.value = value;

    best.dispatchEvent(new Event("input", { bubbles: true }));
    best.dispatchEvent(new Event("change", { bubbles: true }));
    best.dispatchEvent(new Event("blur", { bubbles: true }));
    best.blur();

    return true;
  }, date).catch(() => false);

  if (!ok) return null;

  return {
    strategy: "dom-tool" as Strategy,
    action: {
      selector: "date-dom-tool",
      description: `Set date ${date.display}`,
      method: "fill",
      arguments: [date.display],
    } as StagehandAction,
  };
}

async function setTimeTool(stagehand: Stagehand, step: TestStep) {
  const page = await getActivePage(stagehand);
  const time = extractTime(step.instruction);
  if (!time) return null;

  const text = normalize(step.instruction);
  const isStart = text.includes("start") || text.includes("startzeit");
  const isEnd = text.includes("end") || text.includes("ende") || text.includes("endzeit");

  if (!isStart && !isEnd) return null;

  console.log(`🎯 [Locator Tool]: Zeit setzen ${time.full}`);

  const normalSelectors = [
    isStart ? 'input[name*="start" i]' : "",
    isEnd ? 'input[name*="end" i]' : "",
    isEnd ? 'input[name*="ende" i]' : "",
    'input[type="time"]',
  ].filter(Boolean);

  for (const selector of normalSelectors) {
    const ok = await typeIntoSelector(page, selector, time.full);
    if (ok) {
      return {
        strategy: "locator-tool" as Strategy,
        action: {
          selector,
          description: `Set time ${time.full}`,
          method: "type",
          arguments: [time.full],
        } as StagehandAction,
      };
    }
  }

  const spinbuttons = page.locator('[role="spinbutton"], input[role="spinbutton"]');
  const count = await spinbuttons.count().catch(() => 0);

  if (count >= 4) {
    const hourIndex = isStart ? 0 : 2;
    const minuteIndex = isStart ? 1 : 3;

    try {
      await typeIntoLocator(spinbuttons.nth(hourIndex), time.hour);
      await wait(page, 100);
      await typeIntoLocator(spinbuttons.nth(minuteIndex), time.minute);
      await wait(page, 200);

      return {
        strategy: "locator-tool" as Strategy,
        action: {
          selector: "spinbutton-time-tool",
          description: `Set time ${time.full}`,
          method: "type",
          arguments: [time.full],
        } as StagehandAction,
      };
    } catch {
      return null;
    }
  }

  return null;
}

async function editTableDescriptionTool(stagehand: Stagehand, step: TestStep) {
  const page = await getActivePage(stagehand);
  const value = extractValue(step.instruction) || "terminbeschreibung";

  console.log(`🎯 [Locator Tool]: Tabellen-Beschreibung setzen ${value}`);

  const directSelectors = [
    "textarea",
    'input[name*="beschreibung" i]',
    'input[name*="description" i]',
    '[contenteditable="true"]',
  ];

  for (const selector of directSelectors) {
    const ok = await typeIntoSelector(page, selector, value);
    if (ok) {
      return {
        strategy: "locator-tool" as Strategy,
        action: {
          selector,
          description: `Set description ${value}`,
          method: "type",
          arguments: [value],
        } as StagehandAction,
      };
    }
  }

  const clicked = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll("td, [role='cell'], div, span")
    ) as HTMLElement[];

    let best: HTMLElement | null = null;
    let bestScore = -1;

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;

      const context = [
        el.innerText,
        el.textContent,
        el.getAttribute("aria-label"),
        el.parentElement?.innerText,
        el.parentElement?.parentElement?.innerText,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      let score = 0;
      if (context.includes("beschreibung")) score += 12;
      if (context.includes("startzeit")) score += 3;
      if (context.includes("endzeit")) score += 3;
      if (context.includes("pause")) score += 2;
      if (rect.left > window.innerWidth * 0.35) score += 2;

      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (!best || bestScore < 4) return false;

    best.scrollIntoView({ block: "center", inline: "center" });
    best.focus();
    best.click();
    return true;
  }).catch(() => false);

  if (!clicked) return null;

  await wait(page, 200);

  const ok = await page.evaluate((val: string) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return false;

    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      const proto = active instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;

      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(active, val);
      else active.value = val;

      active.dispatchEvent(new Event("input", { bubbles: true }));
      active.dispatchEvent(new Event("change", { bubbles: true }));
      active.dispatchEvent(new Event("blur", { bubbles: true }));
      active.blur();
      return true;
    }

    if (active.isContentEditable) {
      active.innerText = val;
      active.dispatchEvent(new Event("input", { bubbles: true }));
      active.dispatchEvent(new Event("change", { bubbles: true }));
      active.dispatchEvent(new Event("blur", { bubbles: true }));
      active.blur();
      return true;
    }

    return false;
  }, value).catch(() => false);

  if (!ok) return null;

  return {
    strategy: "locator-tool" as Strategy,
    action: {
      selector: "table-description-tool",
      description: `Set table description ${value}`,
      method: "type",
      arguments: [value],
    } as StagehandAction,
  };
}

async function runToolStrategy(stagehand: Stagehand, step: TestStep) {
  const toolType = classifyStep(step);

  if (toolType === "navigation") {
    return await navigateTool(stagehand, step);
  }

  if (toolType === "date") {
    return await setDateTool(stagehand, step);
  }

  if (toolType === "time") {
    return await setTimeTool(stagehand, step);
  }

  if (toolType === "table-description") {
    return await editTableDescriptionTool(stagehand, step);
  }

  return null;
}

async function executeStagehandActionWithRepair(
  page: any,
  stagehand: Stagehand,
  action: StagehandAction
) {
  const result: any = await stagehand.act(action, {
    timeout: 30000,
    serverCache: false,
  });

  if (result && result.success === true) {
    return result;
  }

  const msg = result?.message || "stagehand.act failed";
  const hasValue =
    action.arguments &&
    action.arguments.length > 0 &&
    typeof action.arguments[0] === "string";

  const unsupported =
    msg.includes("unsupported-element") ||
    msg.includes("Failed to fill element") ||
    msg.includes("Error Filling Element");

  if (unsupported && hasValue) {
    const locator = await getLocator(page, action.selector);

    try {
      await typeIntoLocator(locator, action.arguments![0]);
      return {
        success: true,
        message: "Repaired by locator typing",
      };
    } catch {
      // continue to throw original
    }
  }

  throw new Error(msg);
}

async function runStagehandFlow(options: { allowTools: boolean }) {
  const start = Date.now();
  let stagehand: Stagehand | null = null;

  try {
    stagehand = new Stagehand({
      env: "LOCAL",
      llmClient,
      localBrowserLaunchOptions: {
        headless: HEADLESS,
      },
      verbose: 0,
      disablePino: true,
      selfHeal: false,
    });

    await stagehand.init();

    let page = stagehand.context.activePage();

    if (!page) {
      page = await stagehand.context.newPage();
    }

    await page.goto(APP_URL, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });

    await wait(page, 800);

    for (const step of steps) {
      console.log(`\n🚀 Schritt ${step.id}: ${step.instruction}`);

      let stepSuccess = false;
      const failedAttempts: string[] = [];

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        let observedActions: StagehandAction[] = [];
        let chosenAction: StagehandAction | undefined;
        let strategy: Strategy = "stagehand";

        try {
          if (options.allowTools) {
            const toolResult = await runToolStrategy(stagehand, step);

            if (toolResult) {
              strategy = toolResult.strategy;
              chosenAction = toolResult.action;

              report.fallbackCount++;

              report.actions.push({
                stepId: step.id,
                step: step.instruction,
                attempt,
                strategy,
                observedActions: [],
                chosenAction,
                success: true,
              });

              report.completedSteps++;
              stepSuccess = true;
              console.log(`✅ Erfolgreich mit ${strategy}`);
              break;
            }
          }

          const observeInstruction = buildObserveInstruction(step, failedAttempts);

          observedActions = (await stagehand.observe(observeInstruction, {
            timeout: 30000,
            serverCache: false,
          })) as StagehandAction[];

          chosenAction = pickBestAction(step, observedActions);

          const pageNow = await getActivePage(stagehand);
          await executeStagehandActionWithRepair(pageNow, stagehand, chosenAction);

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            strategy,
            observedActions,
            chosenAction,
            success: true,
          });

          report.completedSteps++;
          stepSuccess = true;
          console.log("✅ Erfolgreich mit Stagehand");
          break;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);

          console.log(`❌ Fehler im Schritt ${step.id} Attempt ${attempt}:`, message);

          report.retryCount++;
          failedAttempts.push(message);

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            strategy,
            observedActions,
            chosenAction,
            success: false,
            error: message,
          });

          report.errors.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            strategy,
            error: message,
          });

          await sleep(message.includes("429") || message.includes("402") ? 8000 : 1000);
        }
      }

      if (!stepSuccess) {
        console.log(`\n🛑 Step ${step.id} failed after ${MAX_ATTEMPTS} attempts.`);
        report.failedSteps++;
        break;
      }

      const currentPage = stagehand.context.activePage();
      if (currentPage) await wait(currentPage, 300);
    }

    const validation = await validateStagehandResult(stagehand);

    report.validation = validation;
    report.success =
      report.completedSteps === report.totalSteps &&
      report.failedSteps === 0 &&
      validation.success === true;

    report.durationMs = Date.now() - start;

    await writeReport();
  } finally {
    if (stagehand) {
      await stagehand.close().catch(() => {});
    }
  }
}

async function validateStagehandResult(stagehand: Stagehand) {
  const page = await getActivePage(stagehand);

  for (let i = 0; i < 10; i++) {
    const found = await page.evaluate(() => {
      const t = document.body.innerText.toLowerCase();
      return (
        t.includes("erfolg") ||
        t.includes("erfolgreich") ||
        t.includes("gespeichert") ||
        t.includes("testtermin") ||
        t.includes("terminbeschreibung")
      );
    }).catch(() => false);

    if (found) break;
    await wait(page, 500);
  }

  const url = page.url();
  const bodyText = await page.evaluate(() => document.body.innerText).catch(() => "");
  const lower = bodyText.toLowerCase();

  const successText =
    lower.includes("erfolg") ||
    lower.includes("erfolgreich") ||
    lower.includes("gespeichert") ||
    lower.includes("erfolgreich gespeichert");

  const appointmentCreated =
    lower.includes("testtermin") ||
    lower.includes("terminbeschreibung");

  const timeLooksCorrect =
    lower.includes("09:00") ||
    lower.includes("09:\n00") ||
    lower.includes("09:\r\n00");

  const endTimeLooksCorrect =
    lower.includes("10:00") ||
    lower.includes("10:\n00") ||
    lower.includes("10:\r\n00");

  const expectedTexts = (process.env.EXPECTED_TEXTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const expectedTextsFound =
    expectedTexts.length === 0
      ? true
      : expectedTexts.every((txt) => lower.includes(txt.toLowerCase()));

  const success =
    expectedTexts.length > 0
      ? expectedTextsFound
      : successText || appointmentCreated || (timeLooksCorrect && endTimeLooksCorrect);

  return {
    success,
    successText,
    appointmentCreated,
    timeLooksCorrect,
    endTimeLooksCorrect,
    expectedTexts,
    expectedTextsFound,
    url,
    bodyTextPreview: bodyText.slice(0, 1800),
  };
}

async function runBrowserUseFullTask() {
  console.log("\n🐍 Starte browser-use als separaten Volltask...");

  try {
    const res = await axios.post(
      PYTHON_AGENT_URL,
      {
        url: APP_URL,
        task: browserUseFullTask,
        headless: HEADLESS,
        max_steps: Number(process.env.BROWSER_USE_MAX_STEPS || 30),
      },
      {
        timeout: Number(process.env.BROWSER_USE_TIMEOUT_MS || 180000),
      }
    );

    report.browserUseResult = {
      success: res.data?.success === true,
      finalState: res.data?.final_state,
      error: res.data?.error,
    };

    console.log("🐍 browser-use result:");
    console.log(JSON.stringify(report.browserUseResult, null, 2));
  } catch (err: any) {
    report.browserUseResult = {
      success: false,
      error: err.message,
    };

    console.log("🐍 browser-use failed:", err.message);
  }
}

async function writeReport() {
  await fs.mkdir("evaluation-results", { recursive: true });

  await fs.writeFile(
    "evaluation-results/hybrid-plus-browser-use-result.json",
    JSON.stringify(report, null, 2),
    "utf-8"
  );
}

async function main() {
  console.log("Mode:", AGENT_MODE);
  console.log("LLM Provider:", LLM_PROVIDER);
  console.log("Stagehand Model:", STAGEHAND_MODEL);
  console.log("Browser-use Model:", BROWSER_USE_MODEL);

  if (AGENT_MODE === "browser-use-only") {
    await runBrowserUseFullTask();
    await writeReport();

    const ok = report.browserUseResult?.success === true;
    process.exit(ok ? 0 : 1);
  }

  if (AGENT_MODE === "stagehand-only") {
    await runStagehandFlow({ allowTools: false });
    await writeReport();
    process.exit(report.success ? 0 : 1);
  }

  if (AGENT_MODE === "hybrid") {
    await runStagehandFlow({ allowTools: true });

    if (!report.success && process.env.RUN_BROWSER_USE_ON_FAILURE === "true") {
      console.log("\n⚠️ Hybrid failed. Running browser-use fallback...");
      await runBrowserUseFullTask();
      await writeReport();
    }

    const ok = report.success || report.browserUseResult?.success === true;
    process.exit(ok ? 0 : 1);
  }

  if (AGENT_MODE === "compare") {
    await runStagehandFlow({ allowTools: true });
    await runBrowserUseFullTask();
    await writeReport();

    const ok = report.success || report.browserUseResult?.success === true;
    process.exit(ok ? 0 : 1);
  }

  throw new Error(`Unknown AGENT_MODE: ${AGENT_MODE}`);
}

main().catch(async (err) => {
  report.success = false;

  report.errors.push({
    critical: true,
    error: err instanceof Error ? err.message : String(err),
  });

  await writeReport();

  console.error("🛑 Kritischer Fehler:", err);
  process.exit(1);
});