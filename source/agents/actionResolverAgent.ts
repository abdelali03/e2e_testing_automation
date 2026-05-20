import { ActionPlan, ClassifiedStep, UiSnapshot } from "../types.js";
import { askJson } from "../llm.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function hasWord(text: string, word: string) {
  return new RegExp(`\\b${word}\\b`, "i").test(text);
}

function extractQuoted(text: string) {
  const match = text.match(/["']([^"']+)["']/);
  return match ? match[1].trim() : null;
}

function extractEmail(text: string) {
  const match = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0] : null;
}

function extractValue(classified: ClassifiedStep) {
  return (
    classified.targetValue ||
    extractEmail(classified.step) ||
    extractQuoted(classified.step) ||
    classified.step.match(/\bwith\s+(.+)$/i)?.[1]?.trim() ||
    classified.step.match(/\bmit\s+(.+)$/i)?.[1]?.trim() ||
    null
  );
}

function isDescriptionStep(classified: ClassifiedStep) {
  const n = normalize(classified.step);
  const l = normalize(classified.targetLabel);

  return (
    n.includes("beschreibung") ||
    n.includes("description") ||
    l.includes("beschreibung") ||
    l.includes("description")
  );
}

function isAddRowStep(text: string) {
  const n = normalize(text);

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

function visibleClickTarget(step: string, snapshot: UiSnapshot) {
  const n = normalize(step);

  const names = [
    ...(snapshot.links || []),
    ...(snapshot.buttons || []),
  ]
    .map((el: any) =>
      String(el.text || el.label || el.ariaLabel || el.title || el.testId || "").trim()
    )
    .filter(Boolean);

  for (const name of names) {
    if (n.includes(normalize(name))) return name;
  }

  const known = [
    "Registrieren",
    "ANMELDEN",
    "Anmelden",
    "Passwort vergessen",
    "Zurück zur Anmeldung",
    "Termine",
    "Start",
    "Template",
    "PRÜFEN UND SPEICHERN",
    "Speichern",
    "TERMINE ERSTELLEN",
  ];

  for (const item of known) {
    if (n.includes(normalize(item))) return item;
  }

  return step
    .replace(/\bclick\b/gi, "")
    .replace(/\bthe\b/gi, "")
    .replace(/\bbutton\b/gi, "")
    .replace(/\blink\b/gi, "")
    .replace(/\bor\b/gi, "")
    .trim();
}

function safeFallbackPlan(
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): ActionPlan {
  const value = extractValue(classified);
  const n = normalize(classified.step);

  if (classified.type === "time" && value) {
    const label =
      n.includes("start") ? "start" :
      n.includes("ende") || n.includes("end") ? "ende" :
      "unknown";

    return {
      stepId: classified.stepId,
      step: classified.step,
      goal: classified.step,
      targetType: "time-field",
      confidence: 0.9,
      reasoningShort: "Use known time primitive.",
      actions: [{ type: "set-time", label, value }],
      validation: { type: "time-equals", label, value },
    };
  }

  if (classified.type === "table") {
    const target = value || classified.targetValue || classified.targetLabel;

    return {
      stepId: classified.stepId,
      step: classified.step,
      goal: classified.step,
      targetType: "table-row",
      confidence: 0.85,
      reasoningShort: "Click table row containing target.",
      actions: [{ type: "click-row-containing", text: target }],
      validation: { type: "row-opened", value: target },
    };
  }

  if (classified.type === "click" || classified.type === "navigation") {
    if (isAddRowStep(classified.step)) {
      return {
        stepId: classified.stepId,
        step: classified.step,
        goal: classified.step,
        targetType: "icon-button",
        confidence: 0.85,
        reasoningShort: "Click add/plus button by accessible selector.",
        actions: [
          {
            type: "click-selector",
            selector:
              '[aria-label*="Zeile hinzufügen" i], [aria-label*="hinzufügen" i], [aria-label*="add" i], [data-testid*="add" i], [data-testid*="plus" i], button:has-text("+")',
          },
        ],
        validation: { type: "none" },
      };
    }

    const text = visibleClickTarget(classified.step, snapshot);

    return {
      stepId: classified.stepId,
      step: classified.step,
      goal: classified.step,
      targetType: "button",
      confidence: 0.85,
      reasoningShort: `Click visible text "${text}".`,
      actions: [{ type: "click-text", text, exact: false }],
      validation: { type: "none" },
    };
  }

  /*
    Kritisch:
    Keine normalen Inputs generisch füllen.
    Wenn form-fill normal ist und Playwright es nicht konnte, soll Stagehand oder klarer Fehler kommen.
    Nur editable cells dürfen hier geplant werden.
  */
  if (classified.type === "form-fill" && value && isDescriptionStep(classified)) {
    return {
      stepId: classified.stepId,
      step: classified.step,
      goal: classified.step,
      targetType: "editable-table-cell",
      confidence: 0.85,
      reasoningShort:
        "Only allowed form-fill repair here: editable table/grid cell.",
      actions: [
        {
          type: "click-cell",
          columnHeader: "Beschreibung",
          rowText: null,
          offsetY: 45,
        },
        {
          type: "keyboard-type",
          value,
          clearFirst: true,
        },
        {
          type: "press",
          key: "Enter",
        },
      ],
      validation: {
        type: "text-or-input-contains",
        value,
        label: "Beschreibung",
      },
    };
  }

  return {
    stepId: classified.stepId,
    step: classified.step,
    goal: classified.step,
    targetType: "unknown",
    confidence: 0.1,
    reasoningShort:
      "No safe Action Resolver plan. Known element tools or Stagehand should handle this.",
    actions: [],
    validation: { type: "none" },
  };
}

export async function resolveActionPlan(
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): Promise<ActionPlan> {
  const fallback = safeFallbackPlan(classified, snapshot);

  /*
    Für bekannte normale Formularfelder kein LLM-Plan.
    Das verhindert falsche generic selectors.
  */
  if (
    classified.type === "form-fill" &&
    !isDescriptionStep(classified)
  ) {
    return fallback;
  }

  /*
    Für bekannte sichere Fälle reicht fallback.
  */
  if (
    ["time", "table", "click", "navigation"].includes(classified.type) &&
    fallback.actions.length > 0
  ) {
    return fallback;
  }

  const prompt = `
You are a browser automation repair planner.

You create action plans ONLY for difficult UI components:
- editable table/grid cells
- icon-only buttons
- unknown UI structures
- custom components

Do NOT create generic normal input selectors.
Never use selector like:
[aria-label], [placeholder], input:not([type="password"])

Classified step:
${JSON.stringify(classified, null, 2)}

UI snapshot:
${JSON.stringify(
  {
    url: snapshot.url,
    title: snapshot.title,
    text: snapshot.visibleTextPreview,
    inputs: snapshot.inputs.slice(0, 30),
    buttons: snapshot.buttons.slice(0, 30),
    links: snapshot.links.slice(0, 30),
    selects: snapshot.selects.slice(0, 20),
    timeFields: snapshot.timeFields,
    tables: snapshot.tables.slice(0, 10),
  },
  null,
  2
)}

Allowed primitive actions:
- click-selector
- click-text
- click-row-containing
- click-cell
- keyboard-type
- press
- set-time
- set-checkbox
- select-option
- wait

Return ONLY JSON ActionPlan.
`;

  try {
    const plan = await askJson<ActionPlan>(prompt);

    if (!plan || !Array.isArray(plan.actions) || plan.actions.length === 0) {
      return fallback;
    }

    /*
      Guardrail:
      Kein gefährlicher normal-input Fallback.
    */
    const dangerous = plan.actions.some((a: any) => {
      return (
        a.type === "fill-selector" &&
        String(a.selector || "").includes("input:not")
      );
    });

    if (dangerous) return fallback;

    return {
      ...plan,
      stepId: classified.stepId,
      step: classified.step,
      actions: plan.actions.slice(0, 8),
      validation: plan.validation || { type: "none" },
    };
  } catch {
    return fallback;
  }
}