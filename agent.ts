import "dotenv/config";
import fs from "fs/promises";
import OpenAI from "openai";
import { Stagehand } from "@browserbasehq/stagehand";

type TestStep = {
  id: number;
  instruction: string;
  value?: string;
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
  observationInstruction: string;
  observedActions: StagehandAction[];
  chosenAction?: StagehandAction;
  success: boolean;
  error?: string;
};

const APP_URL = process.env.APP_URL || "http://localhost:82/login";
const MODEL = process.env.OPENROUTER_MODEL || "openai/gpt-oss-120b:free";

if (!process.env.OPENROUTER_API_KEY) {
  throw new Error("OPENROUTER_API_KEY fehlt in .env");
}

const openrouter = new OpenAI({
  apiKey: process.env.OPENROUTER_API_KEY,
  baseURL: "https://openrouter.ai/api/v1",
});

const steps: TestStep[] = [
  {
    id: 1,
    instruction: "Click the Registrieren button or link to open the registration form",
  },
  {
    id: 2,
    instruction: "Fill the email address field",
    value: "test@conet.de",
  },
  {
    id: 3,
    instruction: "Fill the first name field / Vorname",
    value: "test",
  },
  {
    id: 4,
    instruction: "Fill the last name field / Nachname",
    value: "test",
  },
  {
    id: 5,
    instruction: "Open the Erfahrungsstufe dropdown",
  },
  {
    id: 6,
    instruction: "Select Junior from the Erfahrungsstufe dropdown options",
  },
  {
    id: 7,
    instruction: "Fill the password field",
    value: "Passwort123",
  },
  {
    id: 8,
    instruction: "Fill the repeat password / Passwort wiederholen field",
    value: "Passwort123",
  },
  {
    id: 9,
    instruction: "Click the final Registrieren submit button",
  },
];

const report = {
  scenarioName: "Stagehand Single-Agent Registration Flow",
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
  const failedText =
    failedAttempts.length > 0
      ? `Previously failed attempts:\n${failedAttempts.join("\n")}`
      : "No previous failed attempts.";

  if (step.value) {
    return `
Find the best actionable UI element for this E2E test step:

Step:
${step.instruction}

Value to enter:
${step.value}

${failedText}

Return actions that can complete this exact step.
Prefer visible, enabled, semantic fields/buttons.
If this is a text input, the action should be fill/type with the provided value.
If this is a dropdown, first find the dropdown trigger or the visible option depending on the step.
`;
  }

  return `
Find the best actionable UI element for this E2E test step:

Step:
${step.instruction}

${failedText}

Return actions that can complete this exact step.
Prefer visible, enabled, semantic buttons, links, dropdowns, or options.
`;
}

async function chooseBestAction(
  step: TestStep,
  actions: StagehandAction[],
  failedAttempts: string[]
): Promise<StagehandAction> {
  if (actions.length === 0) {
    throw new Error("Stagehand observe returned no actions");
  }

  if (actions.length === 1) {
    return patchActionArguments(step, actions[0]);
  }

  const prompt = `
You are selecting the best browser action for an E2E test.

Current step:
${JSON.stringify(step, null, 2)}

Observed candidate actions:
${JSON.stringify(actions, null, 2)}

Failed attempts:
${failedAttempts.length ? failedAttempts.join("\n") : "none"}

Rules:
- Return only valid JSON.
- Choose exactly one action from the observed candidates.
- Do not invent a new selector.
- Use the exact selector of the selected candidate.
- If step has a value, ensure arguments contains that value when method is fill/type.
- For dropdown option selection, choose the action that clicks the visible option, not the input field.

Return:
{
  "selector": "exact selector from candidates",
  "description": "candidate description",
  "method": "click | fill | type | press",
  "arguments": ["optional value"]
}
`;

  const res = await openrouter.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content:
          "You are a strict JSON selector. Return only valid JSON. No markdown.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
    temperature: 0.1,
    response_format: { type: "json_object" },
  });

  const raw = res.choices[0]?.message?.content;

  if (!raw) {
    throw new Error("OpenRouter returned empty action selection");
  }

  const cleaned = raw
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const selected = JSON.parse(cleaned) as StagehandAction;

  const matchingCandidate = actions.find(
    (a) => a.selector === selected.selector
  );

  if (!matchingCandidate) {
    throw new Error(
      `LLM selected a selector that was not observed: ${selected.selector}`
    );
  }

  return patchActionArguments(step, {
    ...matchingCandidate,
    method: selected.method || matchingCandidate.method,
    arguments: selected.arguments || matchingCandidate.arguments,
  });
}

function patchActionArguments(step: TestStep, action: StagehandAction) {
  const method = action.method || inferMethodFromStep(step);

  if (step.value && ["fill", "type"].includes(method)) {
    return {
      ...action,
      method,
      arguments: [step.value],
    };
  }

  return {
    ...action,
    method,
  };
}

function inferMethodFromStep(step: TestStep) {
  const text = step.instruction.toLowerCase();

  if (
    text.includes("fill") ||
    text.includes("type") ||
    text.includes("eingeben")
  ) {
    return "fill";
  }

  return "click";
}

async function validateResult(page: any) {
  const url = page.url();
  const bodyText = await page.locator("body").innerText().catch(() => "");

  const lower = bodyText.toLowerCase();

  const success =
    url.toLowerCase().includes("login") === false ||
    lower.includes("dashboard") ||
    lower.includes("erfolgreich") ||
    lower.includes("success") ||
    lower.includes("registrierung") ||
    lower.includes("abmelden") ||
    lower.includes("logout");

  return {
    success,
    url,
    containsDashboard: lower.includes("dashboard"),
    containsSuccess: lower.includes("success") || lower.includes("erfolgreich"),
    containsLogout: lower.includes("logout") || lower.includes("abmelden"),
    bodyTextPreview: bodyText.slice(0, 1000),
  };
}

async function writeReport() {
  await fs.mkdir("evaluation-results", { recursive: true });
  await fs.writeFile(
    "evaluation-results/stagehand-agent-result.json",
    JSON.stringify(report, null, 2),
    "utf-8"
  );
}

async function run() {
  const start = Date.now();

  let stagehand: Stagehand | null = null;

  try {
    console.log("🧠 Model:", MODEL);
    console.log("🌐 App:", APP_URL);

    stagehand = new Stagehand({
      env: "LOCAL",

      /*
        Falls deine installierte Stagehand-Version hier meckert:
        1. Lass Codex/TS die Constructor Types prüfen.
        2. Die neue Stagehand-Doku zeigt auch model als String oder Objekt bei observe().
        3. Deshalb geben wir das Modell unten zusätzlich direkt bei observe() mit.
      */
      model: {
        modelName: MODEL,
        apiKey: process.env.OPENROUTER_API_KEY,
      },

      localBrowserLaunchOptions: {
        headless: false,
      },
    } as any);

    await stagehand.init();

    const page = stagehand.context.pages()[0];

    await page.goto(APP_URL, {
      waitUntil: "domcontentloaded",
    });

    await page.waitForTimeout(2000);

    for (const step of steps) {
      console.log(`\n🚀 Schritt ${step.id}: ${step.instruction}`);

      let stepSuccess = false;
      const failedAttempts: string[] = [];

      for (let attempt = 1; attempt <= 3; attempt++) {
        const observationInstruction = buildObserveInstruction(
          step,
          failedAttempts
        );

        let observedActions: StagehandAction[] = [];
        let chosenAction: StagehandAction | undefined;

        try {
          console.log(`🔎 Stagehand observe attempt ${attempt}...`);

          observedActions = (await stagehand.observe(observationInstruction, {
            timeout: 45000,

            /*
              Modell hier explizit setzen.
              Offizielle Doku zeigt, dass observe() ein model als String
              oder Objekt akzeptieren kann.
            */
            model: {
              modelName: MODEL,
              apiKey: process.env.OPENROUTER_API_KEY,
            },
          } as any)) as StagehandAction[];

          console.log("👀 Observed actions:");
          console.log(JSON.stringify(observedActions.slice(0, 5), null, 2));

          chosenAction = await chooseBestAction(
            step,
            observedActions,
            failedAttempts
          );

          console.log("🤖 Chosen action:");
          console.log(JSON.stringify(chosenAction, null, 2));

          await stagehand.act(chosenAction as any);

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            observationInstruction,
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
            observationInstruction,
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

          await sleep(1500);
        }
      }

      if (!stepSuccess) {
        report.failedSteps++;
        console.log(`🛑 Schritt endgültig fehlgeschlagen: ${step.instruction}`);
        break;
      }

      await page.waitForTimeout(1000);
    }

    const validation = await validateResult(page);

    report.validation = validation;
    report.success =
      report.completedSteps === report.totalSteps && validation.success;
    report.durationMs = Date.now() - start;

    console.log("\n📊 REPORT:");
    console.log(JSON.stringify(report, null, 2));

    await writeReport();

    if (report.success) {
      console.log("\n✅ Stagehand Agent erfolgreich beendet.");
      process.exit(0);
    } else {
      console.log("\n⚠️ Stagehand Agent mit Fehlern beendet.");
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