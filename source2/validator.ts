import { Page } from "playwright";
import { Operation, ResolvedTarget, UIModel, ValidationResult } from "./types.js";

async function locatorFromSelector(page: Page, selector: string) {
  if (selector.startsWith("css:")) {
    return page.locator(selector.slice(4)).first();
  }

  if (selector.startsWith("label:")) {
    return page.getByLabel(new RegExp(selector.slice(6), "i")).first();
  }

  if (selector.startsWith("text:")) {
    return page.getByText(new RegExp(selector.slice(5), "i")).first();
  }

  return page.locator(selector).first();
}

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

export async function validateOperation(
  page: Page,
  operation: Operation,
  target: ResolvedTarget | null,
  modelAfter: UIModel,
  beforeUrl: string
): Promise<ValidationResult> {
  if (operation.type === "fill-text" || operation.type === "fill-password") {
    if (!target) {
      return { success: false, reason: "No target for fill validation." };
    }

    if (!operation.value) {
      return { success: false, reason: "No expected value." };
    }

    const fresh = modelAfter.elements.find((e) => {
      if (e.uid === target.element.uid) return true;

      const sameLabel =
        normalize(e.label) &&
        normalize(target.element.label) &&
        normalize(e.label) === normalize(target.element.label);

      return sameLabel && e.kind === target.element.kind;
    });

    const actual = fresh?.value ?? null;

    return {
      success: actual === operation.value,
      reason:
        actual === operation.value
          ? "Target field contains expected value."
          : `Target field expected "${operation.value}", got "${actual}".`,
      actual,
      expected: operation.value
    };
  }

  if (operation.type === "open-dropdown") {
  const hasOptions = modelAfter.elements.some(
    (e) => e.kind === "option" && e.visible
  );

  const hasListbox = modelAfter.elements.some(
    (e) => e.role === "listbox" && e.visible
  );

  return {
    success: hasOptions || hasListbox,
    reason:
      hasOptions || hasListbox
        ? "Dropdown options/listbox visible."
        : "Dropdown open could not be confirmed."
  };
}

  if (operation.type === "select-option") {
    if (!operation.value) {
      return { success: false, reason: "No selected value expected." };
    }

    const visible = modelAfter.textPreview.toLowerCase().includes(operation.value.toLowerCase());
    const selectHasValue = modelAfter.elements.some((e) => {
      return (
        ["select", "combobox"].includes(e.kind) &&
        normalize(e.value).includes(normalize(operation.value))
      );
    });

    return {
      success: visible || selectHasValue,
      reason: visible || selectHasValue
        ? "Selected option appears selected/visible."
        : `Selected option "${operation.value}" not confirmed.`
    };
  }

  if (operation.type === "click-link" || operation.type === "click-button" || operation.type === "click-table-row") {
    const urlChanged = page.url() !== beforeUrl;

    return {
      success: true,
      reason: urlChanged
        ? "Click caused URL change."
        : "Click completed; deeper validation deferred to following step/final state."
    };
  }

  if (operation.type === "set-time") {
    return {
      success: true,
      reason: "Time already validated inside executor."
    };
  }

  if (operation.type === "set-switch") {
    return {
      success: true,
      reason: "Switch execution completed."
    };
  }

  return {
    success: true,
    reason: "No strict validator for operation."
  };
}

export async function validateFinalState(page: Page, expectedTexts: string[]) {
  const body = await page.locator("body").innerText().catch(() => "");
  const missing = expectedTexts.filter((text) => !normalize(body).includes(normalize(text)));

  return {
    success: missing.length === 0,
    reason:
      missing.length === 0
        ? "All final expected texts found."
        : `Missing final texts: ${missing.join(", ")}`,
    missing
  };
}