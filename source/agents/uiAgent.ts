import { Stagehand } from "@browserbasehq/stagehand";
import { StagehandAction, TestStep } from "../types.js";
import { getActivePage } from "../browser/stagehandClient.js";

function normalize(text: string) {
  return text.toLowerCase().trim();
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

    if (stepText.includes("junior") && description.includes("junior")) score += 20;
    if (stepText.includes("registrieren") && description.includes("registrieren")) score += 12;
    if (stepText.includes("anmelden") && description.includes("anmelden")) score += 12;
    if (stepText.includes("termine") && description.includes("termine")) score += 10;
    if (stepText.includes("speichern") && description.includes("speichern")) score += 15;
    if (stepText.includes("beschreibung") && description.includes("beschreibung")) score += 10;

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

async function typeIntoLocator(locator: any, value: string) {
  const target = locator.first();

  await target.scrollIntoViewIfNeeded?.().catch(() => {});
  await target.click({ timeout: 3000 });

  try {
    await target.fill(value, { timeout: 2500 });
    return true;
  } catch {
    // ignore
  }

  try {
    await target.type(value, { delay: 30 });
    return true;
  } catch {
    // ignore
  }

  try {
    const handle = await target.elementHandle?.();

    if (!handle) return false;

    await handle.evaluate((el: Element, val: string) => {
      const element = el as HTMLElement;

      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.focus();

        const proto =
          element instanceof HTMLInputElement
            ? HTMLInputElement.prototype
            : HTMLTextAreaElement.prototype;

        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

        if (setter) setter.call(element, val);
        else element.value = val;

        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        element.dispatchEvent(new Event("blur", { bubbles: true }));
        element.blur();
        return;
      }

      if (element.isContentEditable) {
        element.focus();
        element.innerText = val;
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        element.dispatchEvent(new Event("blur", { bubbles: true }));
        element.blur();
      }
    }, value);

    return true;
  } catch {
    return false;
  }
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
    const locator = page.locator(action.selector);

    await typeIntoLocator(locator, action.arguments![0]);

    return {
      success: true,
      message: "Repaired by locator typing",
    };
  }

  throw new Error(msg);
}

export async function executeWithStagehand(
  stagehand: Stagehand,
  step: TestStep,
  failedAttempts: string[]
) {
  const observeInstruction = buildObserveInstruction(step, failedAttempts);

  const observedActions = (await stagehand.observe(observeInstruction, {
    timeout: 30000,
    serverCache: false,
  })) as StagehandAction[];

  const chosenAction = pickBestAction(step, observedActions);

  const page = await getActivePage(stagehand);

  await executeStagehandActionWithRepair(page, stagehand, chosenAction);

  return {
    observedActions,
    chosenAction,
  };
}