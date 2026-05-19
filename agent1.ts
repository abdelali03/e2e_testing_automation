import "dotenv/config";
import fs from "fs/promises";
import OpenAI from "openai";
import { Stagehand, CustomOpenAIClient } from "@browserbasehq/stagehand";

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
  observedActions: StagehandAction[];
  chosenAction?: StagehandAction;
  success: boolean;
  error?: string;
};

const APP_URL = process.env.APP_URL || "http://localhost:82/login";
const LOGIN_URL = process.env.LOGIN_URL || "http://localhost:82/login";
const MODEL = process.env.OPENROUTER_MODEL || "google/gemma-4-26b-a4b-it";

if (!process.env.OPENROUTER_API_KEY) {
  throw new Error("OPENROUTER_API_KEY fehlt in .env");
}

const openrouterClient = new OpenAI({
  apiKey: process.env.OPENROUTER_API_KEY,
  baseURL: "https://openrouter.ai/api/v1",
  defaultHeaders: {
    "HTTP-Referer": "http://localhost:82",
    "X-OpenRouter-Title": "Bachelor Thesis E2E Agent",
  },
});

const llmClient = new CustomOpenAIClient({
  modelName: MODEL,
  client: openrouterClient,
});

const steps: TestStep[] = [
  { id: 1, instruction: "Click the Registrieren button or link to open the registration form" },
  { id: 2, instruction: "Fill the email address field with test@conet.de" },
  { id: 3, instruction: "Fill the Vorname field with test" },
  { id: 4, instruction: "Fill the Nachname field with test" },
  { id: 5, instruction: "Open the Erfahrungsstufe dropdown" },
  { id: 6, instruction: "Click the Junior option in the open Erfahrungsstufe dropdown" },
  { id: 7, instruction: "Fill the password field with Passwort123" },
  { id: 8, instruction: "Fill the repeat password field / Passwort wiederholen with Passwort123" },
  { id: 9, instruction: "Click the final Registrieren submit button" },

  // deterministisch, weil nach Registrierung die App den DOM oft verändert
  { id: 10, instruction: "Navigate to login page" },

  { id: 11, instruction: "Fill the username or email field with test@conet.de" },
  { id: 12, instruction: "Fill the login password field with Passwort123" },
  { id: 13, instruction: "Click the ANMELDEN login button" },
  { id: 14, instruction: "Click the Termine navigation button" },

  { id: 15, instruction: "Fill the Name des Termins field with testtermin" },
  { id: 16, instruction: "Fill the Kurzbeschreibung field with terminbeschreibung" },

  // timepicker möglichst atomar halten
  { id: 17, instruction: "Set Start time hour to 09" },
  { id: 18, instruction: "Set Start time minute to 00" },

  { id: 19, instruction: "Set Ende time hour to 10" },
  { id: 20, instruction: "Set Ende time minute to 00" },

  // Datepicker bleibt schwierig; wir lassen Stagehand suchen, prüfen aber richtig
  { id: 21, instruction: "Set date field to 19.05.2026" },

  { id: 22, instruction: "Click the Termin erstellen button" },
];

const report = {
  scenarioName: "Stagehand OpenRouter E2E Flow",
  provider: "openrouter",
  modelUsed: MODEL,
  appUrl: APP_URL,
  success: false,
  totalSteps: steps.length,
  completedSteps: 0,
  failedSteps: 0,
  retryCount: 0,
  durationMs: 0,
  validation: null as null | Record<string, unknown>,
  actions: [] as ActionLog[],
  errors: [] as Array<Record<string, unknown>>,
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildObserveInstruction(step: TestStep, failedAttempts: string[]) {
  return `
Find the best visible actionable UI element for this E2E step:

${step.instruction}

Failed attempts:
${failedAttempts.length ? failedAttempts.join("\n") : "none"}

Rules:
- Return only actionable visible elements.
- For text fields, choose fill/type with the value mentioned in the step.
- For dropdowns, use atomic actions: first open dropdown, then click option.
- For time/date fields, prefer the specific hour/minute/day/month/year field mentioned.
- Do not invent elements.
`;
}

function pickBestAction(step: TestStep, actions: StagehandAction[]) {
  if (!actions.length) {
    throw new Error("Stagehand observe returned no actions");
  }

  const stepText = step.instruction.toLowerCase();

  if (stepText.includes("junior")) {
    return (
      actions.find((a) => a.description.toLowerCase().includes("junior")) ||
      actions[0]
    );
  }

  if (stepText.includes("start time hour") || stepText.includes("start zeit hour")) {
    return (
      actions.find((a) => {
        const d = a.description.toLowerCase();
        return d.includes("start") && (d.includes("hour") || d.includes("stunde"));
      }) ||
      actions.find((a) => a.description.toLowerCase().includes("hour")) ||
      actions[0]
    );
  }

  if (stepText.includes("start time minute") || stepText.includes("start zeit minute")) {
    return (
      actions.find((a) => {
        const d = a.description.toLowerCase();
        return d.includes("start") && (d.includes("minute") || d.includes("min"));
      }) ||
      actions.find((a) => a.description.toLowerCase().includes("minute")) ||
      actions[0]
    );
  }

  if (stepText.includes("ende time hour") || stepText.includes("end time hour")) {
    return (
      actions.find((a) => {
        const d = a.description.toLowerCase();
        return (d.includes("ende") || d.includes("end")) && (d.includes("hour") || d.includes("stunde"));
      }) ||
      actions.find((a) => a.description.toLowerCase().includes("hour")) ||
      actions[0]
    );
  }

  if (stepText.includes("ende time minute") || stepText.includes("end time minute")) {
    return (
      actions.find((a) => {
        const d = a.description.toLowerCase();
        return (d.includes("ende") || d.includes("end")) && (d.includes("minute") || d.includes("min"));
      }) ||
      actions.find((a) => a.description.toLowerCase().includes("minute")) ||
      actions[0]
    );
  }

  if (stepText.includes("date") || stepText.includes("datum")) {
    return (
      actions.find((a) => {
        const d = a.description.toLowerCase();
        return d.includes("date") || d.includes("datum") || d.includes("day");
      }) ||
      actions[0]
    );
  }

  if (
    stepText.includes("final") &&
    (stepText.includes("registrieren") || stepText.includes("submit"))
  ) {
    return (
      actions.find((a) => a.description.toLowerCase().includes("registrieren")) ||
      actions[0]
    );
  }

  if (stepText.includes("termin erstellen") || stepText.includes("create")) {
    return (
      actions.find((a) => {
        const d = a.description.toLowerCase();
        return d.includes("create") || d.includes("erstellen") || d.includes("appointment");
      }) ||
      actions[0]
    );
  }

  if (stepText.includes("password") || stepText.includes("passwort")) {
    return (
      actions.find((a) => a.description.toLowerCase().includes("passwort")) ||
      actions.find((a) => a.description.toLowerCase().includes("password")) ||
      actions[0]
    );
  }

  if (stepText.includes("termine")) {
    return (
      actions.find((a) => a.description.toLowerCase().includes("termine")) ||
      actions[0]
    );
  }

  return actions[0];
}

async function validateResult(stagehand: Stagehand) {
  const page = stagehand.context.activePage();

  if (!page) {
    return {
      success: false,
      reason: "No active page found",
    };
  }

  const url = page.url();

  const bodyText = await page
    .evaluate(() => document.body.innerText)
    .catch(() => "");

  const lower = bodyText.toLowerCase();

  const success =
    url.toLowerCase().includes("/termine") &&
    (
      lower.includes("erfolg") ||
      lower.includes("erfolgreich") ||
      lower.includes("termin(e) wurde") ||
      lower.includes("gespeicherte termine")
    );

  return {
    success,
    url,
    containsErfolg: lower.includes("erfolg") || lower.includes("erfolgreich"),
    containsSavedAppointments:
      lower.includes("gespeicherte termine") || lower.includes("aktuelle termine"),
    bodyTextPreview: bodyText.slice(0, 1500),
  };
}

async function writeReport() {
  await fs.mkdir("evaluation-results", { recursive: true });

  await fs.writeFile(
    "evaluation-results/stagehand-openrouter-result.json",
    JSON.stringify(report, null, 2),
    "utf-8"
  );
}

async function handleDeterministicStep(stagehand: Stagehand, step: TestStep) {
  const page = stagehand.context.activePage();

  if (!page) {
    throw new Error("No active page for deterministic step");
  }

  const text = step.instruction.toLowerCase();

  if (text.includes("navigate to login page")) {
    await page.goto(LOGIN_URL, {
      waitUntil: "domcontentloaded",
      timeoutMs: 30000,
    });

    await page.waitForTimeout(500);

    return {
      handled: true,
      action: {
        selector: "direct-navigation",
        description: "Navigate directly to login page",
        method: "navigate",
        arguments: [LOGIN_URL],
      } as StagehandAction,
    };
  }

  return {
    handled: false,
    action: undefined,
  };
}

async function run() {
  const start = Date.now();

  let stagehand: Stagehand | null = null;

  try {
    console.log("🧠 Model:", MODEL);
    console.log("🌐 App:", APP_URL);

    stagehand = new Stagehand({
      env: "LOCAL",
      llmClient,
      localBrowserLaunchOptions: {
        headless: false,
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
      timeoutMs: 30000,
    });

    await page.waitForTimeout(800);

    for (const step of steps) {
      console.log(`\n🚀 Schritt ${step.id}: ${step.instruction}`);

      let stepSuccess = false;
      const failedAttempts: string[] = [];

      for (let attempt = 1; attempt <= 3; attempt++) {
        let observedActions: StagehandAction[] = [];
        let chosenAction: StagehandAction | undefined;

        try {
          const deterministic = await handleDeterministicStep(stagehand, step);

          if (deterministic.handled) {
            chosenAction = deterministic.action;

            report.actions.push({
              stepId: step.id,
              step: step.instruction,
              attempt,
              observedActions: [],
              chosenAction,
              success: true,
            });

            report.completedSteps++;
            stepSuccess = true;

            console.log("✅ Deterministisch erfolgreich!");
            break;
          }

          const observeInstruction = buildObserveInstruction(
            step,
            failedAttempts
          );

          console.log(`🔎 Stagehand observe attempt ${attempt}...`);

          observedActions = (await stagehand.observe(observeInstruction, {
            timeout: 30000,
            serverCache: false,
          })) as StagehandAction[];

          console.log("👀 Observed actions:");
          console.log(JSON.stringify(observedActions.slice(0, 6), null, 2));

          chosenAction = pickBestAction(step, observedActions);

          console.log("🤖 Chosen action:");
          console.log(JSON.stringify(chosenAction, null, 2));

          const result: any = await stagehand.act(chosenAction, {
            timeout: 30000,
            serverCache: false,
          });

          console.log("🎬 Act result:");
          console.log(JSON.stringify(result, null, 2));

          if (!result || result.success !== true) {
            throw new Error(
              result?.message || "stagehand.act returned success=false"
            );
          }

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            observedActions,
            chosenAction,
            success: true,
          });

          report.completedSteps++;
          stepSuccess = true;

          console.log("✅ Erfolgreich!");
          break;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);

          console.log("❌ Fehler:", message);

          report.retryCount++;

          failedAttempts.push(message);

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            observedActions,
            chosenAction,
            success: false,
            error: message,
          });

          report.errors.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            error: message,
          });

          if (message.includes("429")) {
            console.log("⏳ Rate limit erkannt. Warte länger...");
            await sleep(8000);
          } else {
            await sleep(1000);
          }
        }
      }

      if (!stepSuccess) {
        report.failedSteps++;
        console.log(`🛑 Schritt endgültig fehlgeschlagen: ${step.instruction}`);
        break;
      }

      await sleep(300);
    }

    const validation = await validateResult(stagehand);

    report.validation = validation;
    report.success =
      report.completedSteps === report.totalSteps &&
      validation.success === true &&
      report.failedSteps === 0;

    report.durationMs = Date.now() - start;

    console.log("\n📊 REPORT:");
    console.log(JSON.stringify(report, null, 2));

    await writeReport();

    if (report.success) {
      console.log("\n✅ Stagehand + OpenRouter Agent erfolgreich beendet.");
      process.exit(0);
    } else {
      console.log("\n⚠️ Stagehand + OpenRouter Agent mit Fehlern beendet.");
      process.exit(1);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    report.success = false;
    report.durationMs = Date.now() - start;
    report.errors.push({
      critical: true,
      error: message,
    });

    await writeReport();

    console.error("🛑 Kritischer Fehler:", message);
    process.exit(1);
  } finally {
    if (stagehand) {
      await stagehand.close().catch(() => {});
    }
  }
}

run();

const steps: TestStep[] = [
  { id: 1, instruction: "Click the Registrieren button or link to open the registration form" },
  { id: 2, instruction: "Fill the email address field with test@conet.de" },
  { id: 3, instruction: "Fill the Vorname field with test" },
  { id: 4, instruction: "Fill the Nachname field with test" },
  { id: 5, instruction: "Open the Erfahrungsstufe dropdown" },
  { id: 6, instruction: "Click the Junior option in the open Erfahrungsstufe dropdown" },
  { id: 7, instruction: "Fill the password field with Passwort123" },
  { id: 8, instruction: "Fill the repeat password field / Passwort wiederholen with Passwort123" },
  { id: 9, instruction: "Click the final Registrieren submit button" },
  { id: 10, instruction: "Navigate to login page" },
  { id: 11, instruction: "Fill the username or email field with test@conet.de" },
  { id: 12, instruction: "Fill the login password field with Passwort123" },
  { id: 13, instruction: "Click the ANMELDEN login button" },
  { id: 14, instruction: "Click the Termine navigation button" },
  { id: 15, instruction: "Fill the Name des Termins field with testtermin" },
  { id: 16, instruction: "Fill the Kurzbeschreibung field with terminbeschreibung" },
  
  // Diese Schritte werden jetzt vollautomatisch mathematisch präzise abgefangen
  { id: 17, instruction: "Set Start time hour to 09" },
  { id: 18, instruction: "Set Start time minute to 00" },
  { id: 19, instruction: "Set Ende time hour to 10" },
  { id: 20, instruction: "Set Ende time minute to 00" },
  { id: 21, instruction: "Set date field to 19.05.2026" },
  
  { id: 22, instruction: "Click the Termin erstellen button" },
];



const steps: TestStep[] = [
  { id: 11, instruction: "Fill the username or email field with aelamine@conet.de" },
  { id: 12, instruction: "Fill the login password field with 12345678" },
  { id: 13, instruction: "Click the ANMELDEN login button" },
  { id: 14, instruction: "Click the Termine navigation button" },
  { id: 15, instruction: "Fill the Name des Termins field with testtermin" },
  { id: 16, instruction: "Fill the Kurzbeschreibung field with terminbeschreibung" },
  { id: 17, instruction: "Set Start time to 09:00" },
  { id: 18, instruction: "Set Ende time to 10:00" },
  { id: 19, instruction: "Set date field to 19.05.2026" },
  { id: 20, instruction: "Click the Termin erstellen button" },
];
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