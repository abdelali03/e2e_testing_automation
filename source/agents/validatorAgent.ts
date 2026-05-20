import { Page } from "playwright";
import { ClassifiedStep } from "../types.js";
import { readFieldValueByLabelForValidation } from "./playwrightExecutorAgent.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

async function bodyContains(page: Page, value: string) {
  const body = await page.locator("body").innerText().catch(() => "");
  return normalize(body).includes(normalize(value));
}

async function readSpinbuttonValues(page: Page) {
  return await page.evaluate(() => {
    return Array.from(
      document.querySelectorAll("[role='spinbutton'], input[role='spinbutton']")
    ).map((el: any) => {
      if ("value" in el) return el.value || el.getAttribute("aria-valuetext") || "";
      return (
        el.textContent ||
        el.getAttribute("aria-valuetext") ||
        el.getAttribute("aria-valuenow") ||
        ""
      ).trim();
    });
  });
}

function extractTime(value: string | null | undefined) {
  const match = String(value || "").match(/(\d{1,2}):(\d{2})/);

  if (!match) return null;

  return {
    hour: match[1].padStart(2, "0"),
    minute: match[2].padStart(2, "0"),
    full: `${match[1].padStart(2, "0")}:${match[2].padStart(2, "0")}`,
  };
}

export async function validateStep(page: Page, classified: ClassifiedStep) {
  if (classified.type === "form-fill" || classified.type === "login") {
    if (!classified.targetValue) {
      return {
        success: false,
        reason: "No target value for form-fill validation.",
      };
    }

    const actual = await readFieldValueByLabelForValidation(
      page,
      classified.targetLabel
    );

    return {
      success: actual === classified.targetValue,
      reason:
        actual === classified.targetValue
          ? "Target field contains expected value."
          : `Target field "${classified.targetLabel}" expected "${classified.targetValue}", got "${actual}".`,
      actual,
      expected: classified.targetValue,
      label: classified.targetLabel,
    };
  }

  if (classified.type === "time") {
    const time = extractTime(classified.targetValue);

    if (!time) {
      return {
        success: false,
        reason: "No valid expected time.",
      };
    }

    const n = normalize(classified.step + " " + classified.targetLabel);
    const label =
      n.includes("start") ? "start" :
      n.includes("ende") || n.includes("end") ? "ende" :
      null;

    if (!label) {
      return {
        success: false,
        reason: "Cannot determine time label.",
      };
    }

    const values = await readSpinbuttonValues(page);
    const hourIndex = label === "start" ? 0 : 2;
    const minuteIndex = label === "start" ? 1 : 3;

    const actualHour = String(values[hourIndex] || "").padStart(2, "0");
    const actualMinute = String(values[minuteIndex] || "").padStart(2, "0");

    const ok =
      actualHour.includes(time.hour) &&
      actualMinute.includes(time.minute);

    return {
      success: ok,
      reason: ok
        ? "Time value matches."
        : `Expected ${time.full}, got spinbuttons ${JSON.stringify(values)}.`,
      values,
    };
  }

  if (classified.type === "dropdown") {
    if (!classified.targetValue) {
      /*
        Open-dropdown validation:
        success if listbox/options are visible OR no hard failure.
        Einige MUI-Komponenten rendern options nur in portal.
      */
      const optionCount = await page.getByRole("option").count().catch(() => 0);
      const listboxCount = await page.getByRole("listbox").count().catch(() => 0);

      return {
        success: optionCount > 0 || listboxCount > 0,
        reason:
          optionCount > 0 || listboxCount > 0
            ? "Dropdown appears open."
            : "Dropdown open could not be confirmed.",
      };
    }

    const visible = await bodyContains(page, classified.targetValue);

    return {
      success: visible,
      reason: visible
        ? "Selected option/value is visible."
        : `Dropdown value "${classified.targetValue}" not visible.`,
    };
  }

  if (classified.type === "click" || classified.type === "navigation") {
    return {
      success: true,
      reason: "Click validation is handled by state sync/final validation.",
    };
  }

  if (classified.type === "table") {
    return {
      success: true,
      reason: "Table click validation is handled by URL/state sync.",
    };
  }

  if (classified.type === "switch" || classified.type === "checkbox") {
    return {
      success: true,
      reason: "Switch validation currently deferred.",
    };
  }

  if (classified.targetValue) {
    const visible = await bodyContains(page, classified.targetValue);

    return {
      success: visible,
      reason: visible
        ? "Target value visible."
        : `Target value "${classified.targetValue}" not visible.`,
    };
  }

  return {
    success: true,
    reason: "No strict validation rule for this step.",
  };
}

export async function validateFinalState(page: Page) {
  const expectedTexts = String(process.env.EXPECTED_TEXTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const body = await page.locator("body").innerText().catch(() => "");

  const missing = expectedTexts.filter(
    (text) => !normalize(body).includes(normalize(text))
  );

  return {
    success: missing.length === 0,
    missing,
    reason:
      missing.length === 0
        ? "All expected final texts found."
        : `Missing expected texts: ${missing.join(", ")}`,
  };
}