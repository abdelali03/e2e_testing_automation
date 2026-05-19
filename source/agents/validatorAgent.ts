import { Page } from "playwright";
import { ClassifiedStep } from "../types.js";
import { EXPECTED_TEXTS, USE_LLM_CLASSIFIER } from "../config.js";
import { askJson } from "../llm.js";

type ValidationResult = {
  success: boolean;
  skipped?: boolean;
  method?: string;
  reason?: string;
  expected?: string | null;
  actual?: string | null;
  field?: string;
  values?: string[];
  bodyTextPreview?: string;
  llm?: {
    success: boolean;
    confidence: number;
    reason: string;
  };
};

function normalize(text: string | null | undefined) {
  return String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractTime(value: string | null | undefined) {
  if (!value) return null;

  const match = value.match(/(\d{1,2})[:.](\d{2})/);
  if (!match) return null;

  return {
    hour: match[1].padStart(2, "0"),
    minute: match[2].padStart(2, "0"),
    full: `${match[1].padStart(2, "0")}:${match[2].padStart(2, "0")}`,
  };
}

function extractDate(value: string | null | undefined) {
  if (!value) return null;

  const german = value.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (german) {
    return {
      display: `${german[1].padStart(2, "0")}.${german[2].padStart(2, "0")}.${german[3]}`,
      iso: `${german[3]}-${german[2].padStart(2, "0")}-${german[1].padStart(2, "0")}`,
      compact: `${german[1].padStart(2, "0")}${german[2].padStart(2, "0")}${german[3]}`,
    };
  }

  const iso = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return {
      display: `${iso[3]}.${iso[2]}.${iso[1]}`,
      iso: `${iso[1]}-${iso[2]}-${iso[3]}`,
      compact: `${iso[3]}${iso[2]}${iso[1]}`,
    };
  }

  return null;
}

async function getBodyText(page: Page) {
  return await page.locator("body").innerText().catch(() => "");
}

async function readSpinbuttonValues(page: Page): Promise<string[]> {
  return await page
    .evaluate(() => {
      const spins = Array.from(
        document.querySelectorAll("[role='spinbutton'], input[role='spinbutton']")
      ) as HTMLElement[];

      return spins.map((el) => {
        if (el instanceof HTMLInputElement) return el.value || "";
        return (
          el.textContent ||
          el.getAttribute("aria-valuetext") ||
          el.getAttribute("aria-valuenow") ||
          ""
        ).trim();
      });
    })
    .catch(() => []);
}

function determineTimeField(classified: ClassifiedStep): "start" | "ende" | null {
  const text = normalize(`${classified.step} ${classified.targetLabel}`);

  if (text.includes("start")) return "start";
  if (text.includes("ende") || text.includes("end")) return "ende";

  return null;
}

async function validateTimeStep(
  page: Page,
  classified: ClassifiedStep
): Promise<ValidationResult> {
  const time = extractTime(classified.targetValue);

  if (!time) {
    return {
      success: false,
      method: "hard-time",
      reason: "No valid time value found in classified.targetValue",
      expected: classified.targetValue,
    };
  }

  const field = determineTimeField(classified);

  if (!field) {
    return {
      success: false,
      method: "hard-time",
      reason: "Could not determine whether target time field is start or ende",
      expected: time.full,
    };
  }

  const values = await readSpinbuttonValues(page);

  if (values.length >= 4) {
    const hourIndex = field === "start" ? 0 : 2;
    const minuteIndex = field === "start" ? 1 : 3;

    const actualHour = String(values[hourIndex] || "").padStart(2, "0");
    const actualMinute = String(values[minuteIndex] || "").padStart(2, "0");

    const success =
      actualHour.includes(time.hour) &&
      actualMinute.includes(time.minute);

    return {
      success,
      method: "hard-time-spinbutton",
      field,
      expected: time.full,
      actual: `${actualHour}:${actualMinute}`,
      values,
      reason: success
        ? "Spinbutton values match expected time"
        : "Spinbutton values do not match expected time",
    };
  }

  const bodyText = await getBodyText(page);
  const normalizedBody = normalize(bodyText);

  const loosePattern = new RegExp(
    `${field === "start" ? "start" : "(ende|end)"}\\s*${escapeRegex(time.hour)}\\s*:?\\s*${escapeRegex(time.minute)}`,
    "i"
  );

  const success =
    loosePattern.test(bodyText) ||
    normalizedBody.includes(`${field} ${time.hour}: ${time.minute}`) ||
    normalizedBody.includes(`${field} ${time.hour}:${time.minute}`);

  return {
    success,
    method: "hard-time-text",
    field,
    expected: time.full,
    actual: success ? time.full : null,
    bodyTextPreview: bodyText.slice(0, 1000),
    reason: success
      ? "Visible text contains expected time"
      : "Visible text does not contain expected time",
  };
}

async function getInputValues(page: Page) {
  return await page
    .evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll("input, textarea, [contenteditable='true']")
      ) as HTMLElement[];

      return inputs.map((el, index) => {
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          return {
            index,
            tag: el.tagName.toLowerCase(),
            type: el.getAttribute("type"),
            name: el.getAttribute("name"),
            placeholder: el.getAttribute("placeholder"),
            ariaLabel: el.getAttribute("aria-label"),
            testId: el.getAttribute("data-testid"),
            value: el.value,
            text: "",
          };
        }

        return {
          index,
          tag: el.tagName.toLowerCase(),
          type: null,
          name: el.getAttribute("name"),
          placeholder: null,
          ariaLabel: el.getAttribute("aria-label"),
          testId: el.getAttribute("data-testid"),
          value: "",
          text: el.innerText || el.textContent || "",
        };
      });
    })
    .catch(() => []);
}

async function validateFormFillStep(
  page: Page,
  classified: ClassifiedStep
): Promise<ValidationResult> {
  const expected = classified.targetValue;

  if (!expected) {
    return {
      success: false,
      method: "hard-form-fill",
      reason: "No target value for form-fill validation",
      expected,
    };
  }

  const values = await getInputValues(page);
  const expectedNorm = normalize(expected);

  const exactMatch = values.find((item: any) => {
    return normalize(item.value) === expectedNorm || normalize(item.text) === expectedNorm;
  });

  if (exactMatch) {
    return {
      success: true,
      method: "hard-form-fill-input-values",
      expected,
      actual: exactMatch.value || exactMatch.text,
      reason: "An input/textarea/contenteditable contains the expected value",
    };
  }

  const partialMatch = values.find((item: any) => {
    return (
      normalize(item.value).includes(expectedNorm) ||
      normalize(item.text).includes(expectedNorm)
    );
  });

  if (partialMatch) {
    return {
      success: true,
      method: "hard-form-fill-input-values-partial",
      expected,
      actual: partialMatch.value || partialMatch.text,
      reason: "An input/textarea/contenteditable partially contains the expected value",
    };
  }

  const bodyText = await getBodyText(page);

  if (normalize(bodyText).includes(expectedNorm)) {
    return {
      success: true,
      method: "hard-form-fill-visible-text",
      expected,
      actual: expected,
      bodyTextPreview: bodyText.slice(0, 1000),
      reason: "Visible page text contains the expected value",
    };
  }

  return {
    success: false,
    method: "hard-form-fill",
    expected,
    actual: null,
    bodyTextPreview: bodyText.slice(0, 1000),
    reason: "No input value or visible text contains the expected form value",
  };
}

async function validateDateStep(
  page: Page,
  classified: ClassifiedStep
): Promise<ValidationResult> {
  const date = extractDate(classified.targetValue);

  if (!date) {
    return {
      success: false,
      method: "hard-date",
      reason: "No valid date value found in classified.targetValue",
      expected: classified.targetValue,
    };
  }

  const values = await getInputValues(page);

  const directInputMatch = values.find((item: any) => {
    const value = String(item.value || item.text || "");
    return (
      value.includes(date.display) ||
      value.includes(date.iso) ||
      value.replace(/\D/g, "").includes(date.compact)
    );
  });

  if (directInputMatch) {
    return {
      success: true,
      method: "hard-date-input",
      expected: date.display,
      actual: directInputMatch.value || directInputMatch.text,
      reason: "Date input contains expected date",
    };
  }

  const bodyText = await getBodyText(page);
  const normalizedDigits = bodyText.replace(/\D/g, "");

  const success =
    bodyText.includes(date.display) ||
    bodyText.includes(date.iso) ||
    normalizedDigits.includes(date.compact);

  return {
    success,
    method: "hard-date-text",
    expected: date.display,
    actual: success ? date.display : null,
    bodyTextPreview: bodyText.slice(0, 1000),
    reason: success
      ? "Visible page text contains expected date"
      : "Date not found in inputs or visible text",
  };
}

async function validateClickStep(
  page: Page,
  classified: ClassifiedStep
): Promise<ValidationResult> {
  const bodyText = await getBodyText(page);
  const body = normalize(bodyText);
  const step = normalize(classified.step);
  const label = normalize(classified.targetLabel);

  if (step.includes("termine") || label.includes("termine")) {
    const success =
      page.url().includes("/termine") ||
      body.includes("termin-editor") ||
      body.includes("termine erstellen") ||
      body.includes("gespeicherte termine");

    return {
      success,
      method: "hard-click-termine-state",
      expected: "Termine page/state",
      actual: page.url(),
      bodyTextPreview: bodyText.slice(0, 1000),
      reason: success
        ? "Page is in Termine state"
        : "Page is not in Termine state",
    };
  }

  if (step.includes("anmelden") || label.includes("anmelden") || label.includes("login")) {
    const success =
      page.url() !== "" &&
      (body.includes("login erfolgreich") ||
        body.includes("leistungsnachweise") ||
        page.url().endsWith("/") ||
        page.url().includes("/termine"));

    return {
      success,
      method: "hard-click-login-state",
      expected: "Logged-in state",
      actual: page.url(),
      bodyTextPreview: bodyText.slice(0, 1000),
      reason: success
        ? "Page appears to be in logged-in state"
        : "Page does not appear to be logged-in",
    };
  }

  if (step.includes("termin erstellen") || label.includes("termin erstellen")) {
    const success =
      body.includes("testtermin") ||
      body.includes("terminbeschreibung") ||
      body.includes("gespeichert") ||
      body.includes("erfolg");

    return {
      success,
      method: "hard-click-create-appointment-state",
      expected: "Created appointment state",
      actual: success ? "appointment visible or success text" : null,
      bodyTextPreview: bodyText.slice(0, 1500),
      reason: success
        ? "Appointment appears to be created or success text is visible"
        : "Appointment creation could not be verified",
    };
  }

  return {
    success: true,
    method: "click-validation-deferred",
    skipped: true,
    reason: "Generic click validation deferred to following steps or final validation",
  };
}

async function validateWithLLM(
  page: Page,
  classified: ClassifiedStep,
  hardResult: ValidationResult
): Promise<ValidationResult> {
  if (!USE_LLM_CLASSIFIER) {
    return hardResult;
  }

  const bodyText = await getBodyText(page);
  const values = await readSpinbuttonValues(page);

  try {
    const result = await askJson<{
      success: boolean;
      confidence: number;
      reason: string;
    }>(`
You are a strict UI validation agent.

The deterministic validator was not confident or failed.

Step:
${classified.step}

Classified step:
${JSON.stringify(classified, null, 2)}

Hard validation result:
${JSON.stringify(hardResult, null, 2)}

Current URL:
${page.url()}

Spinbutton values:
${JSON.stringify(values)}

Visible text:
${bodyText.slice(0, 3500)}

Return ONLY JSON:
{
  "success": true | false,
  "confidence": number between 0 and 1,
  "reason": "short reason"
}

Rules:
- Be strict.
- Only return success true if the current UI state clearly reflects the intended step.
- For exact values like time/date/form values, prefer the structured values over visual text.
`);

    if (result.success && result.confidence >= 0.85) {
      return {
        ...hardResult,
        success: true,
        method: `${hardResult.method}+llm-fallback`,
        llm: result,
        reason: `LLM fallback accepted: ${result.reason}`,
      };
    }

    return {
      ...hardResult,
      llm: result,
      reason: `${hardResult.reason || "Hard validation failed"}; LLM did not confidently accept.`,
    };
  } catch {
    return hardResult;
  }
}
async function validateBooleanChoiceStep(
  page: Page,
  classified: ClassifiedStep
): Promise<ValidationResult> {
  const stepText = normalize(classified.step);
  const labelText = normalize(classified.targetLabel);

  const desired =
    classified.targetValue === "false" ||
    stepText.includes("false") ||
    stepText.includes("deaktivieren") ||
    stepText.includes("disable") ||
    stepText.includes("privat")
      ? false
      : true;

  const labelRegex =
    labelText.includes("öffentlicher") ||
    labelText.includes("oeffentlicher") ||
    stepText.includes("öffentlicher termin") ||
    stepText.includes("oeffentlicher termin")
      ? /öffentlicher termin|oeffentlicher termin|öffentlich|oeffentlich/i
      : new RegExp(escapeRegex(classified.targetLabel || classified.step), "i");

  const byLabel = page.getByLabel(labelRegex).first();

  if (await byLabel.count().catch(() => 0)) {
    const checked = await byLabel.isChecked().catch(async () => {
      const attr = await byLabel.getAttribute("aria-checked").catch(() => null);
      return attr === "true";
    });

    return {
      success: checked === desired,
      method: "hard-boolean-label",
      expected: String(desired),
      actual: String(checked),
      reason:
        checked === desired
          ? "Boolean field state matches expected value"
          : "Boolean field state does not match expected value",
    };
  }

  const switches = page.locator('[role="switch"], input[type="checkbox"]');
  const count = await switches.count().catch(() => 0);

  if (count > 0) {
    const target = switches.first();

    const checked = await target.isChecked().catch(async () => {
      const attr = await target.getAttribute("aria-checked").catch(() => null);
      return attr === "true";
    });

    return {
      success: checked === desired,
      method: "hard-boolean-role",
      expected: String(desired),
      actual: String(checked),
      reason:
        checked === desired
          ? "Boolean switch state matches expected value"
          : "Boolean switch state does not match expected value",
    };
  }

  return {
    success: false,
    method: "hard-boolean",
    expected: String(desired),
    actual: null,
    reason: "No switch/checkbox element found for validation",
  };
}
async function validateTableStep(
  page: Page,
  classified: ClassifiedStep
): Promise<ValidationResult> {
  const target = classified.targetValue || classified.targetLabel;
  const bodyText = await getBodyText(page);
  const body = normalize(bodyText);

  if (!target) {
    return {
      success: true,
      skipped: true,
      method: "table-validation-deferred",
      reason: "No target value for table validation. Deferred to next step.",
    };
  }

  const targetNorm = normalize(target);

  const stillVisible = body.includes(targetNorm);

  const editorOpened =
    body.includes("arbeitszeit") ||
    body.includes("pause") ||
    body.includes("tagestyp") ||
    body.includes("speichern") ||
    body.includes("validierungsfehler");

  return {
    success: stillVisible || editorOpened,
    method: "hard-table-row-click",
    expected: target,
    actual: stillVisible ? target : editorOpened ? "editor/table state visible" : null,
    bodyTextPreview: bodyText.slice(0, 1200),
    reason:
      stillVisible || editorOpened
        ? "Table row target is visible or row click opened an editable state"
        : "Could not verify table row click result",
  };
}

export async function validateStep(
  page: Page,
  classified: ClassifiedStep
): Promise<ValidationResult> {
  let hardResult: ValidationResult;

  if (!classified.requiresValidation) {
    return {
      success: true,
      skipped: true,
      method: "validation-not-required",
    };
  }

  switch (classified.type) {
    case "table":
        hardResult = await validateTableStep(page, classified);
        break;
    case "time":
      hardResult = await validateTimeStep(page, classified);
      break;

    case "date":
      hardResult = await validateDateStep(page, classified);
      break;

    case "form-fill":
    case "login":
      hardResult = await validateFormFillStep(page, classified);
      break;

    case "click":
    case "navigation":
      hardResult = await validateClickStep(page, classified);
      break;

    case "checkbox":
    case "radio":
    case "switch":
    hardResult = await validateBooleanChoiceStep(page, classified);
    break;

    default:
      hardResult = {
        success: true,
        skipped: true,
        method: "unknown-validation-deferred",
        reason: `No specific validator for type ${classified.type}`,
      };
  }

  if (hardResult.success) {
    return hardResult;
  }

  const shouldUseLLMFallback =
    classified.type === "click" ||
    classified.type === "navigation" ||
    classified.type === "validation";

  if (!shouldUseLLMFallback) {
    return hardResult;
  }

  return validateWithLLM(page, classified, hardResult);
}

export async function validateFinalState(page: Page) {
  await page.waitForTimeout(1200);

  const bodyText = await getBodyText(page);
  const lower = normalize(bodyText);

  const expectedTextsFound =
    EXPECTED_TEXTS.length === 0
      ? true
      : EXPECTED_TEXTS.every((text) => lower.includes(normalize(text)));

  const successText =
    lower.includes("erfolg") ||
    lower.includes("erfolgreich") ||
    lower.includes("gespeichert") ||
    lower.includes("erstellt");

  const created =
    lower.includes("testtermin") ||
    lower.includes("terminbeschreibung");

  const result = {
    success: EXPECTED_TEXTS.length > 0 ? expectedTextsFound : successText || created,
    expectedTexts: EXPECTED_TEXTS,
    expectedTextsFound,
    successText,
    created,
    url: page.url(),
    bodyTextPreview: bodyText.slice(0, 1800),
  };

  if (result.success) {
    return result;
  }

  if (!USE_LLM_CLASSIFIER) {
    return result;
  }

  try {
    const llm = await askJson<{
      success: boolean;
      confidence: number;
      reason: string;
    }>(`
You are validating the final result of an E2E test.

Expected outcome:
An appointment with name "testtermin" and/or description "terminbeschreibung" should have been created.

Current URL:
${page.url()}

Visible text:
${bodyText.slice(0, 4000)}

Hard validation:
${JSON.stringify(result, null, 2)}

Return ONLY JSON:
{
  "success": true | false,
  "confidence": number between 0 and 1,
  "reason": "short reason"
}

Be strict. Only success if the appointment is clearly visible or a success message is clearly visible.
`);

    if (llm.success && llm.confidence >= 0.85) {
      return {
        ...result,
        success: true,
        llm,
      };
    }

    return {
      ...result,
      llm,
    };
  } catch {
    return result;
  }
}