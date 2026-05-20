import { ClassifiedStep, TestStep, UiSnapshot } from "../types.js";
import { USE_LLM_CLASSIFIER } from "../config.js";
import { askJson } from "../llm.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function hasWord(text: string, word: string) {
  return new RegExp(`\\b${word}\\b`, "i").test(text);
}

function extractEmail(text: string) {
  const match = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0] : null;
}

function extractQuoted(text: string) {
  const match = text.match(/["']([^"']+)["']/);
  return match ? match[1].trim() : null;
}

function extractTime(text: string) {
  const match = text.match(/\b\d{1,2}:\d{2}\b/);
  return match ? match[0] : null;
}

function extractDate(text: string) {
  return (
    text.match(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/)?.[0] ||
    text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ||
    null
  );
}

function extractAfterWithOrMit(text: string) {
  return (
    text.match(/\bwith\s+(.+)$/i)?.[1]?.trim() ||
    text.match(/\bmit\s+(.+)$/i)?.[1]?.trim() ||
    null
  );
}

function extractFillValue(text: string) {
  return (
    extractEmail(text) ||
    extractQuoted(text) ||
    extractAfterWithOrMit(text) ||
    null
  );
}

function isFillIntent(text: string) {
  const n = normalize(text);

  return (
    hasWord(n, "fill") ||
    hasWord(n, "type") ||
    hasWord(n, "enter") ||
    n.includes("ausfüllen") ||
    n.includes("ausfuellen") ||
    n.includes("eingeben") ||
    n.includes("eintragen")
  );
}

function isClickIntent(text: string) {
  const n = normalize(text);

  return (
    hasWord(n, "click") ||
    hasWord(n, "press") ||
    hasWord(n, "open") ||
    n.includes("klick") ||
    n.includes("öffnen") ||
    n.includes("oeffnen")
  );
}

function isAddRowAction(text: string) {
  const n = normalize(text);

  /*
    Wichtig:
    Niemals n.includes("add") verwenden.
    "address" enthält "add" und zerstört sonst E-Mail-Felder.
  */
  return (
    hasWord(n, "add") ||
    hasWord(n, "plus") ||
    n.includes("new row") ||
    n.includes("neue zeile") ||
    n.includes("zeile hinzufügen") ||
    n.includes("zeile hinzufuegen") ||
    n.includes("hinzufügen") ||
    n.includes("hinzufuegen")
  );
}

function isSwitchStep(text: string) {
  const n = normalize(text);

  return (
    hasWord(n, "switch") ||
    hasWord(n, "toggle") ||
    n.includes("schalter") ||
    n.includes("öffentlicher termin") ||
    n.includes("oeffentlicher termin") ||
    n.includes("öffentlich") ||
    n.includes("oeffentlich") ||
    n.includes("aktivieren") ||
    n.includes("deaktivieren") ||
    n.includes("als true") ||
    n.includes("als false")
  );
}

function isDropdownStep(text: string) {
  const n = normalize(text);

  return (
    n.includes("dropdown") ||
    n.includes("select") ||
    n.includes("option") ||
    n.includes("erfahrungsstufe") ||
    n.includes("auswählen") ||
    n.includes("auswaehlen")
  );
}

function isTableRowStep(text: string) {
  const n = normalize(text);

  const mentionsTable =
    hasWord(n, "table") ||
    hasWord(n, "row") ||
    n.includes("tabelle") ||
    n.includes("zeile");

  const wantsRow =
    n.includes("containing") ||
    n.includes("enthält") ||
    n.includes("enthaelt") ||
    extractDate(text) !== null;

  const buttonLike = isAddRowAction(text) || hasWord(n, "button") || hasWord(n, "link");

  return mentionsTable && wantsRow && !buttonLike;
}

function inferFieldLabel(text: string) {
  const n = normalize(text);

  if (n.includes("email address") || n.includes("e-mail") || n.includes("email")) {
    return "E-Mail-Adresse";
  }

  if (n.includes("username") || n.includes("benutzername")) {
    return "Benutzername / E-Mail";
  }

  if (n.includes("repeat password") || n.includes("passwort wiederholen")) {
    return "Passwort wiederholen";
  }

  if (n.includes("password") || n.includes("passwort")) {
    return "Passwort";
  }

  if (n.includes("vorname") || n.includes("first name")) {
    return "Vorname";
  }

  if (n.includes("nachname") || n.includes("last name")) {
    return "Nachname";
  }

  if (n.includes("name des termins") || n.includes("termin name")) {
    return "Name des Termins";
  }

  if (n.includes("kurzbeschreibung")) {
    return "Kurzbeschreibung";
  }

  if (n.includes("beschreibung") || n.includes("description")) {
    return "Beschreibung";
  }

  if (n.includes("erfahrungsstufe")) {
    return "Erfahrungsstufe";
  }

  if (n.includes("datum") || n.includes("date")) {
    return "Datum";
  }

  return text;
}

function makeClassification(
  step: TestStep,
  overrides: Partial<ClassifiedStep>
): ClassifiedStep {
  return {
    stepId: step.id,
    step: step.instruction,
    type: "unknown",
    targetLabel: step.instruction,
    targetValue: null,
    preferredStrategy: "label-first",
    requiresValidation: true,
    validationHint: null,
    confidence: 0.5,
    reasoningShort: "Default classification.",
    ...overrides,
  };
}

function deterministicClassify(step: TestStep): ClassifiedStep | null {
  const raw = step.instruction;
  const n = normalize(raw);

  const value = extractFillValue(raw);
  const time = extractTime(raw);
  const date = extractDate(raw);

  /*
    Fill muss VOR Click kommen.
    Beispiel: "Fill the email address..." darf niemals wegen "address/add" ein Click werden.
  */
  if (isFillIntent(raw) || extractEmail(raw)) {
    if (time && (n.includes("start") || n.includes("ende") || n.includes("end"))) {
      return makeClassification(step, {
        type: "time",
        targetLabel: n.includes("start") ? "Startzeit" : "Endzeit",
        targetValue: time,
        preferredStrategy: "keyboard-first",
        validationHint: time,
        confidence: 0.97,
        reasoningShort: "Deterministic: time field fill.",
      });
    }

    if (date && (n.includes("datum") || n.includes("date"))) {
      return makeClassification(step, {
        type: "date",
        targetLabel: "Datum",
        targetValue: date,
        validationHint: date,
        confidence: 0.97,
        reasoningShort: "Deterministic: date field fill.",
      });
    }

    return makeClassification(step, {
      type: "form-fill",
      targetLabel: inferFieldLabel(raw),
      targetValue: value,
      preferredStrategy: "label-first",
      validationHint: value,
      confidence: 0.97,
      reasoningShort: "Deterministic: normal form fill.",
    });
  }

  if (isSwitchStep(raw)) {
    const wantsFalse =
      n.includes("false") ||
      n.includes("disable") ||
      n.includes("deaktivieren") ||
      n.includes("privat");

    return makeClassification(step, {
      type: "switch",
      targetLabel:
        n.includes("öffentlich") || n.includes("oeffentlich")
          ? "Öffentlicher Termin"
          : inferFieldLabel(raw),
      targetValue: wantsFalse ? "false" : "true",
      validationHint: wantsFalse ? "false" : "true",
      confidence: 0.95,
      reasoningShort: "Deterministic: boolean switch.",
    });
  }

  if (isTableRowStep(raw)) {
    const target = date || extractQuoted(raw) || extractAfterWithOrMit(raw);

    return makeClassification(step, {
      type: "table",
      targetLabel: target ? `table row containing ${target}` : raw,
      targetValue: target,
      preferredStrategy: "role-first",
      validationHint: target,
      confidence: 0.9,
      reasoningShort: "Deterministic: table row action.",
    });
  }

  if (isDropdownStep(raw)) {
    /*
      Zwei Fälle:
      1. "Open Erfahrungsstufe dropdown" -> targetValue null
      2. "Click Junior option" / "Select Junior..." -> targetValue Junior
    */
    const option =
      extractQuoted(raw) ||
      (n.includes("junior") ? "Junior" : null) ||
      extractAfterWithOrMit(raw);

    return makeClassification(step, {
      type: "dropdown",
      targetLabel: n.includes("erfahrungsstufe") ? "Erfahrungsstufe" : inferFieldLabel(raw),
      targetValue: option,
      preferredStrategy: option ? "role-first" : "label-first",
      validationHint: option,
      confidence: 0.9,
      reasoningShort: option
        ? "Deterministic: dropdown option selection."
        : "Deterministic: open dropdown.",
    });
  }

  if (time) {
    return makeClassification(step, {
      type: "time",
      targetLabel:
        n.includes("start") || n.includes("startzeit")
          ? "Startzeit"
          : n.includes("ende") || n.includes("endzeit")
            ? "Endzeit"
            : raw,
      targetValue: time,
      preferredStrategy: "keyboard-first",
      validationHint: time,
      confidence: 0.9,
      reasoningShort: "Deterministic: time value.",
    });
  }

  if (date && !isTableRowStep(raw)) {
    return makeClassification(step, {
      type: "date",
      targetLabel: inferFieldLabel(raw),
      targetValue: date,
      validationHint: date,
      confidence: 0.85,
      reasoningShort: "Deterministic: date value.",
    });
  }

  if (
    isClickIntent(raw) ||
    isAddRowAction(raw) ||
    hasWord(n, "button") ||
    hasWord(n, "link") ||
    n.includes("registrieren") ||
    n.includes("anmelden") ||
    n.includes("speichern") ||
    n.includes("erstellen")
  ) {
    return makeClassification(step, {
      type: "click",
      targetLabel: raw,
      targetValue: null,
      preferredStrategy: "role-first",
      validationHint: null,
      confidence: 0.9,
      reasoningShort: "Deterministic: click/link/button action.",
    });
  }

  return null;
}

function fallbackClassify(step: TestStep): ClassifiedStep {
  return (
    deterministicClassify(step) ||
    makeClassification(step, {
      type: "unknown",
      confidence: 0.35,
      reasoningShort: "Fallback unknown.",
    })
  );
}

function applyGuardrails(
  llmResult: ClassifiedStep,
  step: TestStep
): ClassifiedStep {
  const deterministic = deterministicClassify(step);

  if (deterministic && deterministic.confidence >= 0.85) {
    return {
      ...deterministic,
      reasoningShort:
        deterministic.reasoningShort +
        " LLM ignored because deterministic guardrail is safer.",
    };
  }

  const raw = step.instruction;

  if ((isFillIntent(raw) || extractEmail(raw)) && llmResult.type === "click") {
    return fallbackClassify(step);
  }

  return {
    ...llmResult,
    stepId: step.id,
    step: raw,
    targetLabel: llmResult.targetLabel || raw,
    targetValue: llmResult.targetValue ?? null,
    requiresValidation: true,
  };
}

export async function classifyStepWithLLM(
  step: TestStep,
  snapshot: UiSnapshot
): Promise<ClassifiedStep> {
  const deterministic = deterministicClassify(step);

  if (deterministic && deterministic.confidence >= 0.9) {
    return deterministic;
  }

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
    inputs: snapshot.inputs.slice(0, 30),
    buttons: snapshot.buttons.slice(0, 30),
    links: snapshot.links.slice(0, 30),
    selects: snapshot.selects.slice(0, 20),
    checkboxes: snapshot.checkboxes.slice(0, 20),
    switches: snapshot.switches.slice(0, 20),
    spinbuttons: snapshot.spinbuttons.slice(0, 20),
    timeFields: snapshot.timeFields,
  },
  null,
  2
)}

Return ONLY JSON:
{
  "stepId": number,
  "step": string,
  "type": "navigation" | "login" | "form-fill" | "click" | "dropdown" | "time" | "date" | "checkbox" | "radio" | "switch" | "file-upload" | "table" | "dialog" | "validation" | "unknown",
  "targetLabel": "short label",
  "targetValue": "value to type/select/set, or null",
  "preferredStrategy": "cache-first" | "testid-first" | "label-first" | "role-first" | "keyboard-first" | "stagehand-discovery" | "browser-use",
  "requiresValidation": true,
  "validationHint": "expected value/result or null",
  "confidence": number,
  "reasoningShort": "short reason"
}

Rules:
- Fill/type/enter into field => form-fill.
- "email address" is NOT "add".
- "Open dropdown" => dropdown with targetValue null.
- "Click Junior option" => dropdown with targetValue "Junior".
- Table row containing a date => table.
- Switch/toggle/Öffentlicher Termin => switch.
`;

  try {
    const result = await askJson<ClassifiedStep>(prompt);

    if (!result || !result.type) {
      return fallbackClassify(step);
    }

    return applyGuardrails(result, step);
  } catch {
    return fallbackClassify(step);
  }
}