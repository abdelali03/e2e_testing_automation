import { ActionPlan, ClassifiedStep, UiSnapshot } from "../types.js";
import { askJson } from "../llm.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function fallbackRepairPlan(
  classified: ClassifiedStep,
  error: string,
  previousPlan?: ActionPlan | null
): ActionPlan {
  const text = normalize(classified.step);
  const value = classified.targetValue || "";

  if (
    classified.type === "form-fill" &&
    value &&
    (text.includes("beschreibung") || text.includes("description"))
  ) {
    return {
      stepId: classified.stepId,
      step: classified.step,
      goal: `Repair fill editable description cell with ${value}`,
      targetType: "editable-table-cell",
      confidence: 0.75,
      reasoningShort:
        "Previous plan likely clicked the wrong place or did not enter edit mode. Use robust editable-cell primitive with double click and commit.",
      actions: [
        {
          type: "click-cell",
          columnHeader: "Beschreibung",
          rowText: null,
          offsetY: 45,
          description:
            "Click editable cell under Beschreibung header and force edit mode.",
        },
        {
          type: "press",
          key: "F2",
          description: "Enter edit mode if the grid supports F2.",
        },
        {
          type: "keyboard-type",
          value,
          clearFirst: true,
          description: "Type target value into the active editor.",
        },
        {
          type: "press",
          key: "Enter",
          description: "Commit cell edit with Enter.",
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
    goal: `Repair failed step: ${classified.step}`,
    targetType: "unknown",
    confidence: 0.3,
    reasoningShort: "Generic fallback repair.",
    actions: previousPlan?.actions || [],
    validation: previousPlan?.validation || { type: "none" },
  };
}

export async function resolveRepairActionPlan(args: {
  classified: ClassifiedStep;
  failedPlan?: ActionPlan | null;
  beforeSnapshot: UiSnapshot;
  afterSnapshot: UiSnapshot;
  error: string;
  attempt: number;
}): Promise<ActionPlan> {
  const { classified, failedPlan, beforeSnapshot, afterSnapshot, error, attempt } =
    args;

  const prompt = `
You are a browser automation repair agent.

The previous action did not achieve the goal.
You must diagnose why and create a new executable action plan.

Original classified step:
${JSON.stringify(classified, null, 2)}

Previous failed plan:
${JSON.stringify(failedPlan || null, null, 2)}

Error:
${error}

Before snapshot:
${JSON.stringify(
  {
    url: beforeSnapshot.url,
    text: beforeSnapshot.visibleTextPreview,
    inputs: beforeSnapshot.inputs.slice(0, 40),
    buttons: beforeSnapshot.buttons.slice(0, 40),
    spinbuttons: beforeSnapshot.spinbuttons.slice(0, 20),
    timeFields: beforeSnapshot.timeFields,
    tables: beforeSnapshot.tables?.slice?.(0, 10) || [],
  },
  null,
  2
)}

After snapshot:
${JSON.stringify(
  {
    url: afterSnapshot.url,
    text: afterSnapshot.visibleTextPreview,
    inputs: afterSnapshot.inputs.slice(0, 40),
    buttons: afterSnapshot.buttons.slice(0, 40),
    spinbuttons: afterSnapshot.spinbuttons.slice(0, 20),
    timeFields: afterSnapshot.timeFields,
    tables: afterSnapshot.tables?.slice?.(0, 10) || [],
  },
  null,
  2
)}

Allowed actions:
- click-selector
- click-text
- click-near-text
- click-row-containing
- click-cell
- fill-selector
- keyboard-type
- press
- set-time
- set-checkbox
- select-option
- wait

Important repair rules:
- If text briefly appears but disappears, the value was not committed. Use Enter instead of Tab.
- If clicking a cell did not open an editor, use double click behavior via click-cell + press F2.
- If the target is an editable grid/table cell, do not use generic input selector.
- For description/Beschreibung columns: click the actual cell, enter edit mode, type, then commit with Enter.
- Do not click row action buttons like "Zeile darüber einfügen" or "Zeile darunter einfügen".
- Prefer a plan that verifies the target value remains visible or in an input after commit.

Return ONLY JSON:
{
  "stepId": number,
  "step": string,
  "goal": string,
  "targetType": "normal-input" | "editable-table-cell" | "button" | "icon-button" | "table-row" | "time-field" | "date-field" | "dropdown" | "checkbox-switch" | "unknown",
  "confidence": number,
  "reasoningShort": "short reason",
  "actions": [],
  "validation": {
    "type": "text-or-input-contains" | "url-changed" | "row-opened" | "time-equals" | "checkbox-equals" | "none",
    "value": string | null,
    "label": string | null
  }
}
`;

  try {
    const plan = await askJson<ActionPlan>(prompt);

    if (!plan || !Array.isArray(plan.actions) || plan.actions.length === 0) {
      return fallbackRepairPlan(classified, error, failedPlan);
    }

    return {
      ...plan,
      stepId: classified.stepId,
      step: classified.step,
      actions: plan.actions.slice(0, 8),
    };
  } catch {
    return fallbackRepairPlan(classified, error, failedPlan);
  }
}