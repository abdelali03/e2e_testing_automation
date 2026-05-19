import { ClassifiedStep, TestStep, UiSnapshot } from "../types.js";
import { USE_LLM_CLASSIFIER } from "../config.js";
import { askJson } from "../llm.js";

function normalize(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function extractEmail(text: string) {
  const match = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0] : null;
}

function extractQuoted(text: string) {
  const match = text.match(/["']([^"']+)["']/);
  return match ? match[1] : null;
}

function extractTime(text: string) {
  const match = text.match(/\b\d{1,2}:\d{2}\b/);
  return match ? match[0] : null;
}

function extractDate(text: string) {
  const match = text.match(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/);
  return match ? match[0] : null;
}

function extractValueAfterWith(text: string) {
  const withMatch = text.match(/\bwith\s+(.+)$/i);
  if (withMatch) return withMatch[1].trim();

  const mitMatch = text.match(/\bmit\s+(.+)$/i);
  if (mitMatch) return mitMatch[1].trim();

  return null;
}

function isBooleanSwitchStep(text: string) {
  return (
    text.includes("switch") ||
    text.includes("toggle") ||
    text.includes("schalter") ||
    text.includes("öffentlicher termin") ||
    text.includes("oeffentlicher termin") ||
    text.includes("öffentlich") ||
    text.includes("oeffentlich") ||
    text.includes("aktivieren") ||
    text.includes("deaktivieren") ||
    text.includes("als true") ||
    text.includes("als false")
  );
}

function isButtonClickStep(text: string) {
  return (
    text.includes("button") ||
    text.includes("btn") ||
    text.includes("plus") ||
    text.includes("add") ||
    text.includes("new row") ||
    text.includes("neue zeile") ||
    text.includes("hinzufügen") ||
    text.includes("erstellen") ||
    text.includes("speichern") ||
    text.includes("click") ||
    text.includes("klick")
  );
}

function isTableRowStep(text: string) {
  const mentionsTable =
    text.includes("table") ||
    text.includes("tabelle") ||
    text.includes("row") ||
    text.includes("zeile");

  const rowAction =
    text.includes("click") ||
    text.includes("open") ||
    text.includes("select") ||
    text.includes("klick") ||
    text.includes("öffnen");

  const buttonLike =
    text.includes("button") ||
    text.includes("plus") ||
    text.includes("add") ||
    text.includes("new row") ||
    text.includes("hinzufügen");

  return mentionsTable && rowAction && !buttonLike;
}

function makeDefaultClassification(step: TestStep): ClassifiedStep {
  return {
    stepId: step.id,
    step: step.instruction,
    type: "unknown",
    targetLabel: step.instruction,
    targetValue: null,
    preferredStrategy: "label-first",
    requiresValidation: true,
    validationHint: null,
    confidence: 0.45,
    reasoningShort: "Default classification.",
  };
}

function fallbackClassify(step: TestStep): ClassifiedStep {
  const raw = step.instruction;
  const text = normalize(raw);

  const email = extractEmail(raw);
  const quoted = extractQuoted(raw);
  const time = extractTime(raw);
  const date = extractDate(raw);

  const result = makeDefaultClassification(step);

  if (isBooleanSwitchStep(text)) {
    result.type = "switch";
    result.targetLabel =
      text.includes("öffentlich") || text.includes("oeffentlich")
        ? "Öffentlicher Termin"
        : raw;

    if (
      text.includes("true") ||
      text.includes("enable") ||
      text.includes("aktivieren") ||
      text.includes("öffentlich") ||
      text.includes("oeffentlich")
    ) {
      result.targetValue = "true";
    } else if (
      text.includes("false") ||
      text.includes("disable") ||
      text.includes("deaktivieren") ||
      text.includes("privat")
    ) {
      result.targetValue = "false";
    }

    result.preferredStrategy = "label-first";
    result.validationHint = result.targetValue;
    result.reasoningShort = "Fallback recognized a boolean switch step.";
    return result;
  }

  if (isTableRowStep(text)) {
    result.type = "table";
    result.targetValue = date || quoted;
    result.targetLabel = result.targetValue
      ? `table row containing ${result.targetValue}`
      : raw;
    result.preferredStrategy = "role-first";
    result.validationHint = result.targetValue;
    result.reasoningShort = "Fallback recognized a table row action.";
    return result;
  }

  if (isButtonClickStep(text)) {
    result.type = "click";
    result.targetLabel = raw;
    result.targetValue = null;
    result.preferredStrategy = "role-first";
    result.validationHint = null;
    result.reasoningShort = "Fallback recognized a button/click action.";
    return result;
  }

  if (date) {
    result.type = "date";
    result.targetValue = date;
    result.targetLabel = raw;
    result.preferredStrategy = "label-first";
    result.validationHint = date;
    result.reasoningShort = "Fallback recognized a date input action.";
    return result;
  }

  if (time) {
    result.type = "time";
    result.targetValue = time;
    result.targetLabel = raw;
    result.preferredStrategy = "keyboard-first";
    result.validationHint = time;
    result.reasoningShort = "Fallback recognized a time action.";
    return result;
  }

  if (
    text.includes("fill") ||
    text.includes("type") ||
    text.includes("password") ||
    text.includes("passwort") ||
    text.includes("email") ||
    text.includes("username") ||
    text.includes("name des termins") ||
    text.includes("kurzbeschreibung") ||
    text.includes("beschreibung")
  ) {
    result.type = "form-fill";
    result.targetValue =
      email ||
      quoted ||
      extractValueAfterWith(raw) ||
      raw.split(" with ").pop() ||
      raw.split(" mit ").pop() ||
      null;
    result.targetLabel = raw;
    result.preferredStrategy = "label-first";
    result.validationHint = result.targetValue;
    result.reasoningShort = "Fallback recognized a form-fill action.";
    return result;
  }

  return result;
}

function applyClassificationGuardrails(
  llmResult: ClassifiedStep,
  step: TestStep
): ClassifiedStep {
  const raw = step.instruction;
  const text = normalize(raw);
  const date = extractDate(raw);
  const time = extractTime(raw);

  if (isButtonClickStep(text) && !isTableRowStep(text)) {
    return {
      ...llmResult,
      stepId: step.id,
      step: raw,
      type: "click",
      targetLabel: raw,
      targetValue: null,
      preferredStrategy: "role-first",
      requiresValidation: true,
      validationHint: null,
      confidence: Math.max(llmResult.confidence || 0, 0.8),
      reasoningShort:
        "Guardrail corrected classification to click because the step targets a button/action.",
    };
  }

  if (isTableRowStep(text)) {
    return {
      ...llmResult,
      stepId: step.id,
      step: raw,
      type: "table",
      targetLabel: date ? `table row containing ${date}` : raw,
      targetValue: date || llmResult.targetValue,
      preferredStrategy: "role-first",
      requiresValidation: true,
      validationHint: date || llmResult.targetValue,
      confidence: Math.max(llmResult.confidence || 0, 0.8),
      reasoningShort:
        "Guardrail classified as table because the step targets a table row.",
    };
  }

  if (isBooleanSwitchStep(text)) {
    const targetValue =
      text.includes("false") ||
      text.includes("disable") ||
      text.includes("deaktivieren") ||
      text.includes("privat")
        ? "false"
        : "true";

    return {
      ...llmResult,
      stepId: step.id,
      step: raw,
      type: "switch",
      targetLabel:
        text.includes("öffentlich") || text.includes("oeffentlich")
          ? "Öffentlicher Termin"
          : llmResult.targetLabel || raw,
      targetValue,
      preferredStrategy: "label-first",
      requiresValidation: true,
      validationHint: targetValue,
      confidence: Math.max(llmResult.confidence || 0, 0.8),
      reasoningShort: "Guardrail classified boolean control as switch.",
    };
  }

  if (date && !isTableRowStep(text) && !isButtonClickStep(text)) {
    return {
      ...llmResult,
      stepId: step.id,
      step: raw,
      type: "date",
      targetValue: date,
      preferredStrategy: "label-first",
      validationHint: date,
    };
  }

  if (time) {
    return {
      ...llmResult,
      stepId: step.id,
      step: raw,
      type: "time",
      targetValue: time,
      preferredStrategy: "keyboard-first",
      validationHint: time,
    };
  }

  return {
    ...llmResult,
    stepId: step.id,
    step: raw,
  };
}

export async function classifyStepWithLLM(
  step: TestStep,
  snapshot: UiSnapshot
): Promise<ClassifiedStep> {
  if (!USE_LLM_CLASSIFIER) {
    return fallbackClassify(step);
  }

  const prompt = `
Classify this browser E2E test step.

Step:
${step.instruction}

Visible UI summary:
${snapshot.visibleTextPreview}

Available UI elements:
${JSON.stringify(
  {
    inputs: snapshot.inputs.slice(0, 25),
    buttons: snapshot.buttons.slice(0, 25),
    links: snapshot.links.slice(0, 25),
    selects: snapshot.selects.slice(0, 25),
    checkboxes: snapshot.checkboxes.slice(0, 25),
    radios: snapshot.radios.slice(0, 25),
    switches: snapshot.switches.slice(0, 25),
    spinbuttons: snapshot.spinbuttons.slice(0, 10),
    timeFields: snapshot.timeFields,
  },
  null,
  2
)}

Return ONLY this JSON:
{
  "stepId": number,
  "step": string,
  "type": "navigation" | "login" | "form-fill" | "click" | "dropdown" | "time" | "date" | "checkbox" | "radio" | "switch" | "file-upload" | "table" | "dialog" | "validation" | "unknown",
  "targetLabel": "short human label of the target element",
  "targetValue": "value to type/select/set, or null",
  "preferredStrategy": "cache-first" | "testid-first" | "label-first" | "role-first" | "keyboard-first" | "stagehand-discovery" | "browser-use",
  "requiresValidation": true,
  "validationHint": "what exact visible value/result should be verified, or null",
  "confidence": number between 0 and 1,
  "reasoningShort": "one short sentence"
}

Important rules:
- "Click the plus button to add new row" is type "click", not "table".
- "button", "plus button", "add button", "new row button", "hinzufügen" are type "click".
- "Click the table row containing 01.05.2026" is type "table".
- Date inside a table row is type "table" only when the action targets a row/table.
- Dates like 20.05.2026 are type "date" only when setting/filling a date input/date picker.
- Times like 11:00 or 12:00 are type "time".
- Normal text fields are type "form-fill".
- Buttons and navigation items are type "click".
- MUI/ARIA spinbuttons for time should prefer "keyboard-first".
- "switch", "toggle", "Schalter", "öffentlicher Termin", "als true", "enable", "aktivieren" should be type "switch".
- If the step says "as true", "als true", "enable", "aktivieren", targetValue must be "true".
- If the step says "as false", "als false", "disable", "deaktivieren", targetValue must be "false".
`;

  try {
    const result = await askJson<ClassifiedStep>(prompt);

    if (!result || !result.type || !result.stepId) {
      return fallbackClassify(step);
    }

    return applyClassificationGuardrails(result, step);
  } catch {
    return fallbackClassify(step);
  }
}