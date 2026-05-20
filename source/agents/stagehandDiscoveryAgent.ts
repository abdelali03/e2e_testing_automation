import { Page } from "playwright";
import { Stagehand } from "@browserbasehq/stagehand";
import { ClassifiedStep, ExecutionResult } from "../types.js";

function buildStagehandInstruction(classified: ClassifiedStep) {
  return `
Find and execute the best UI action for this browser automation step.

Step:
${classified.step}

Type:
${classified.type}

Target label:
${classified.targetLabel}

Target value:
${classified.targetValue || "none"}

Rules:
- You are working on the current Playwright page.
- Prefer visible and enabled elements.
- For icon-only buttons, infer intent from aria-label, nearby text, SVG icon, and context.
- If the step mentions plus, add row, new row, Zeile hinzufügen, or hinzufügen, find the button that adds a new row.
- Do not click unrelated navigation buttons.
- Do not navigate away unless the step explicitly requires navigation.
`;
}

function pickBestObservedAction(actions: any[]) {
  if (!Array.isArray(actions) || actions.length === 0) return null;

  const normalized = actions.map((a) => ({
    raw: a,
    text: JSON.stringify(a).toLowerCase(),
  }));

  const addAction = normalized.find(
    (a) =>
      a.text.includes("zeile hinzufügen") ||
      a.text.includes("add row") ||
      a.text.includes("new row") ||
      a.text.includes("plus") ||
      a.text.includes("hinzufügen")
  );

  if (addAction) return addAction.raw;

  const enabled = normalized.find((a) => !a.text.includes("disabled"));

  return enabled?.raw || actions[0];
}

async function tryPlaywrightExecuteDiscoveredAction(
  page: Page,
  classified: ClassifiedStep,
  action: any
): Promise<ExecutionResult | null> {
  const selector = action?.selector;

  if (!selector) return null;

  const locator = page.locator(selector).first();
  const count = await locator.count().catch(() => 0);

  if (count === 0) return null;

  if (
    classified.type === "form-fill" &&
    classified.targetValue &&
    typeof classified.targetValue === "string"
  ) {
    await locator.fill(classified.targetValue);

    return {
      success: true,
      strategy: "stagehand-discovery",
      selector,
      value: classified.targetValue,
    };
  }

  await locator.click({ timeout: 5000 });

  return {
    success: true,
    strategy: "stagehand-discovery",
    selector,
    value: classified.targetValue,
  };
}

export async function executeWithStagehandDiscovery(
  stagehand: Stagehand,
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const instruction = buildStagehandInstruction(classified);
  const stagehandAny = stagehand as any;

  const actions = await stagehandAny.observe(instruction, {
    page,
    timeout: 30000,
    serverCache: false,
  });

  const chosen = pickBestObservedAction(actions);

  if (!chosen) {
    throw new Error("Stagehand discovery returned no actions");
  }

  console.log("🧭 Stagehand observed action:", {
    description: chosen.description,
    method: chosen.method,
    selector: chosen.selector,
    arguments: chosen.arguments,
  });

  const playwrightResult = await tryPlaywrightExecuteDiscoveredAction(
    page,
    classified,
    chosen
  ).catch(() => null);

  if (playwrightResult?.success) {
    return playwrightResult;
  }

  await stagehandAny.act(chosen, {
    page,
    timeout: 30000,
    serverCache: false,
  });

  return {
    success: true,
    strategy: "stagehand-discovery",
    selector: chosen.selector || chosen.description || "stagehand-act",
    value: classified.targetValue,
  };
}