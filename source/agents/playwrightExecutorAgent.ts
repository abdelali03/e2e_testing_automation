import { expect, Page } from "@playwright/test";
import {
  ClassifiedStep,
  ExecutionResult,
  UiSnapshot,
} from "../types.js";

function normalize(text: string) {
  return text.toLowerCase().trim();
}

function extractDateParts(value: string) {
  const m = value.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (!m) return null;

  return {
    display: `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}.${m[3]}`,
    iso: `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`,
  };
}

function extractTimeParts(value: string) {
  const m = value.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;

  return {
    hour: m[1].padStart(2, "0"),
    minute: m[2].padStart(2, "0"),
    full: `${m[1].padStart(2, "0")}:${m[2].padStart(2, "0")}`,
  };
}

async function exists(page: Page, selector: string) {
  return (await page.locator(selector).count().catch(() => 0)) > 0;
}

async function fillAndVerify(locator: any, value: string) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.click({ timeout: 4000 });
  await locator.fill(value, { timeout: 4000 });

  const real = await locator.inputValue().catch(() => null);

  if (real !== null && real !== value) {
    throw new Error(`Fill verification failed. Expected ${value}, got ${real}`);
  }
}

async function fillFirst(
  page: Page,
  selectors: string[],
  value: string
): Promise<string | null> {
  for (const selector of selectors) {
    if (!(await exists(page, selector))) continue;

    const locator = page.locator(selector).first();
    await fillAndVerify(locator, value);

    return selector;
  }

  return null;
}

export async function executeCached(
  page: Page,
  selector: string,
  method: string,
  value?: string | null
) {
  const locator = page.locator(selector).first();

  if (method === "fill" || method === "type") {
    if (!value) throw new Error("Cached fill/type selector has no value");
    await fillAndVerify(locator, value);
    return;
  }

  if (method === "click") {
    await locator.click({ timeout: 5000 });
    return;
  }

  throw new Error(`Unsupported cached method: ${method}`);
}

export async function executeFormFill(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const text = normalize(classified.step);
  const value = classified.targetValue;

  if (!value) {
    throw new Error("No target value for form-fill step");
  }

  if (text.includes("username") || text.includes("email") || text.includes("e-mail")) {
    const selector = await fillFirst(page, [
      '[data-testid="login-email"]',
      '[data-testid="username"]',
      'input[type="email"]',
      'input[name*="email" i]',
      'input[name*="mail" i]',
      'input[name*="user" i]',
      'input[placeholder*="mail" i]',
      'input[placeholder*="email" i]',
      'input',
    ], value);

    if (selector) {
      return { success: true, strategy: "playwright-css", selector, value };
    }
  }

  if (text.includes("password") || text.includes("passwort")) {
    const isRepeat = text.includes("repeat") || text.includes("wiederholen");
    const passwords = page.locator('input[type="password"]');
    const count = await passwords.count().catch(() => 0);

    if (count > 0) {
      const index = isRepeat && count > 1 ? 1 : 0;
      const locator = passwords.nth(index);

      await fillAndVerify(locator, value);

      return {
        success: true,
        strategy: "playwright-css",
        selector: `input[type="password"] >> nth=${index}`,
        value,
      };
    }
  }

  if (text.includes("name des termins") || classified.targetLabel.toLowerCase().includes("name")) {
    const byLabel = page.getByLabel(/name des termins/i).first();

    if (await byLabel.count().catch(() => 0)) {
      await fillAndVerify(byLabel, value);

      return {
        success: true,
        strategy: "playwright-label",
        selector: "getByLabel(/name des termins/i)",
        value,
      };
    }

    const selector = await fillFirst(page, [
      '[data-testid="appointment-name"]',
      'input[name*="termin" i]',
      'input[name*="name" i]',
      'input[placeholder*="name" i]',
    ], value);

    if (selector) {
      return { success: true, strategy: "playwright-css", selector, value };
    }
  }

  if (
    text.includes("kurzbeschreibung") ||
    text.includes("beschreibung") ||
    classified.targetLabel.toLowerCase().includes("beschreibung")
  ) {
    const byLabel = page.getByLabel(/kurzbeschreibung|beschreibung/i).first();

    if (await byLabel.count().catch(() => 0)) {
      await fillAndVerify(byLabel, value);

      return {
        success: true,
        strategy: "playwright-label",
        selector: "getByLabel(/kurzbeschreibung|beschreibung/i)",
        value,
      };
    }

    const selector = await fillFirst(page, [
      '[data-testid="appointment-description"]',
      'textarea',
      'input[name*="beschreibung" i]',
      'input[name*="description" i]',
      'input[placeholder*="beschreibung" i]',
      'input[placeholder*="description" i]',
      '[contenteditable="true"]',
    ], value);

    if (selector) {
      return { success: true, strategy: "playwright-css", selector, value };
    }
  }

  throw new Error(`No form-fill strategy found for: ${classified.step}`);
}

export async function executeClick(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const text = normalize(classified.step);

  const selectors: string[] = [];

  if (text.includes("anmelden") || text.includes("login")) {
    selectors.push(
      '[data-testid="login-submit"]',
      'button:has-text("ANMELDEN")',
      'button:has-text("Anmelden")'
    );
  }

  if (text.includes("termine")) {
    selectors.push(
      '[data-testid="nav-termine"]',
      'button:has-text("Termine")',
      'a:has-text("Termine")',
      'text=Termine'
    );
  }

  if (text.includes("termin erstellen")) {
    selectors.push(
      '[data-testid="appointment-create"]',
      'button:has-text("TERMINE ERSTELLEN")',
      'button:has-text("Termin erstellen")',
      'text=TERMINE ERSTELLEN'
    );
  }

  for (const selector of selectors) {
    if (!(await exists(page, selector))) continue;

    await page.locator(selector).first().click({ timeout: 5000 });

    return {
      success: true,
      strategy: selector.includes("data-testid")
        ? "playwright-testid"
        : "playwright-css",
      selector,
    };
  }

  throw new Error(`No click target found for: ${classified.step}`);
}

async function readSpinbuttonValues(page: Page) {
  return await page.evaluate(() => {
    const spins = Array.from(
      document.querySelectorAll("[role='spinbutton'], input[role='spinbutton']")
    ) as HTMLElement[];

    return spins.map((el) => {
      if (el instanceof HTMLInputElement) return el.value;
      return (
        el.textContent ||
        el.getAttribute("aria-valuetext") ||
        el.getAttribute("aria-valuenow") ||
        ""
      );
    });
  });
}

function toNumber(value: string | undefined | null) {
  const parsed = Number(String(value || "").replace(/\D/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

async function setSpinbuttonByArrow(
  page: Page,
  index: number,
  targetValue: string,
  maxValue: number
) {
  const valuesBefore = await readSpinbuttonValues(page);
  const current = toNumber(valuesBefore[index]);
  const target = toNumber(targetValue);

  const upDistance = (target - current + (maxValue + 1)) % (maxValue + 1);
  const downDistance = (current - target + (maxValue + 1)) % (maxValue + 1);

  const direction = upDistance <= downDistance ? "ArrowUp" : "ArrowDown";
  const steps = Math.min(upDistance, downDistance);

  const spin = page.locator("[role='spinbutton'], input[role='spinbutton']").nth(index);

  await spin.scrollIntoViewIfNeeded().catch(() => {});
  await spin.click({ timeout: 5000 });
  await page.waitForTimeout(150);

  for (let i = 0; i < steps; i++) {
    await page.keyboard.press(direction);
    await page.waitForTimeout(50);
  }

  await page.keyboard.press("Tab");
  await page.waitForTimeout(300);

  const after = await readSpinbuttonValues(page);
  const actual = String(after[index] || "").padStart(2, "0");

  if (!actual.includes(targetValue)) {
    throw new Error(
      `Spinbutton did not keep value. index=${index}, expected=${targetValue}, before=${JSON.stringify(
        valuesBefore
      )}, after=${JSON.stringify(after)}`
    );
  }
}

export async function executeTime(
  page: Page,
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): Promise<ExecutionResult> {
  if (!classified.targetValue) {
    throw new Error("No time value");
  }

  const time = extractTimeParts(classified.targetValue);

  if (!time) {
    throw new Error(`Invalid time value: ${classified.targetValue}`);
  }

  const text = normalize(classified.step);

  const label =
    text.includes("start") || classified.targetLabel.toLowerCase().includes("start")
      ? "start"
      : text.includes("ende") ||
          text.includes("end") ||
          classified.targetLabel.toLowerCase().includes("ende")
        ? "ende"
        : null;

  if (!label) {
    throw new Error(`Cannot determine time label for: ${classified.step}`);
  }

  const testIdPrefix = label === "start" ? "appointment-start" : "appointment-end";
  const testIdHour = `[data-testid="${testIdPrefix}-hour"]`;
  const testIdMinute = `[data-testid="${testIdPrefix}-minute"]`;

  if (await exists(page, testIdHour)) {
    await fillAndVerify(page.locator(testIdHour), time.hour);
    await fillAndVerify(page.locator(testIdMinute), time.minute);

    return {
      success: true,
      strategy: "playwright-testid",
      selector: `${testIdPrefix}-testid`,
      value: time.full,
    };
  }

  const field = snapshot.timeFields.find((f) => f.label === label);

  if (!field) {
    throw new Error(`No observed time field for ${label}`);
  }

  await setSpinbuttonByArrow(page, field.hourIndex, time.hour, 23);
  await setSpinbuttonByArrow(page, field.minuteIndex, time.minute, 59);

  const values = await readSpinbuttonValues(page);
  const expectedIndex = label === "start" ? 0 : 2;

  const hourOk = String(values[expectedIndex] || "").includes(time.hour);
  const minuteOk = String(values[expectedIndex + 1] || "").includes(time.minute);

  if (!hourOk || !minuteOk) {
    throw new Error(
      `Time verification failed for ${label}. Expected ${time.full}, got ${JSON.stringify(values)}`
    );
  }

  return {
    success: true,
    strategy: "playwright-keyboard",
    selector: `${label}-spinbutton-keyboard`,
    value: time.full,
  };
}

export async function executeDate(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  if (!classified.targetValue) {
    throw new Error("No date value");
  }

  const date = extractDateParts(classified.targetValue);

  if (!date) {
    throw new Error(`Invalid date value: ${classified.targetValue}`);
  }

  const testId = '[data-testid="appointment-date"]';

  if (await exists(page, testId)) {
    await fillAndVerify(page.locator(testId), date.iso);

    return {
      success: true,
      strategy: "playwright-testid",
      selector: testId,
      value: date.display,
    };
  }

  const byLabel = page.getByLabel(/datum|date/i).first();

  if (await byLabel.count().catch(() => 0)) {
    await byLabel.click({ timeout: 4000 });

    try {
      await byLabel.fill(date.iso);
    } catch {
      await byLabel.fill(date.display);
    }

    return {
      success: true,
      strategy: "playwright-label",
      selector: "getByLabel(/datum|date/i)",
      value: date.display,
    };
  }

  const selector = await fillFirst(page, [
    'input[type="date"]',
    'input[name*="date" i]',
    'input[name*="datum" i]',
    'input[placeholder*="datum" i]',
  ], date.iso);

  if (selector) {
    return {
      success: true,
      strategy: "playwright-css",
      selector,
      value: date.display,
    };
  }

  throw new Error("No date input found");
}

export async function executeCheckboxOrSwitch(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const stepText = classified.step.toLowerCase();
  const labelText = classified.targetLabel || classified.step;

  const wantsTrue =
    classified.targetValue === "true" ||
    stepText.includes("true") ||
    stepText.includes("aktivieren") ||
    stepText.includes("enable") ||
    stepText.includes("öffentlich") ||
    stepText.includes("oeffentlich");

  const wantsFalse =
    classified.targetValue === "false" ||
    stepText.includes("false") ||
    stepText.includes("deaktivieren") ||
    stepText.includes("disable") ||
    stepText.includes("privat");

  const desired = wantsFalse ? false : wantsTrue ? true : true;

  const labelRegex =
    labelText.toLowerCase().includes("öffentlicher") ||
    labelText.toLowerCase().includes("oeffentlicher") ||
    stepText.includes("öffentlicher termin") ||
    stepText.includes("oeffentlicher termin")
      ? /öffentlicher termin|oeffentlicher termin|öffentlich|oeffentlich/i
      : new RegExp(labelText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

  /*
    1. Beste Strategie: getByLabel.
    Funktioniert oft bei MUI Switch, Checkbox, FormControlLabel.
  */
  const byLabel = page.getByLabel(labelRegex).first();

  if (await byLabel.count().catch(() => 0)) {
    const checked = await byLabel.isChecked().catch(async () => {
      const attr =
        (await byLabel.getAttribute("aria-checked").catch(() => null)) ||
        (await byLabel.getAttribute("checked").catch(() => null));

      return attr === "true" || attr === "";
    });

    if (checked !== desired) {
      await byLabel.click({ timeout: 5000 });
    }

    await page.waitForTimeout(300);

    const checkedAfter = await byLabel.isChecked().catch(async () => {
      const attr =
        (await byLabel.getAttribute("aria-checked").catch(() => null)) ||
        (await byLabel.getAttribute("checked").catch(() => null));

      return attr === "true" || attr === "";
    });

    if (checkedAfter !== desired) {
      throw new Error(
        `Switch validation failed after click. Expected ${desired}, got ${checkedAfter}`
      );
    }

    return {
      success: true,
      strategy: "playwright-label",
      selector: `getByLabel(${labelRegex})`,
      value: String(desired),
    };
  }

  /*
    2. ARIA role switch.
  */
  const switches = page.locator('[role="switch"], input[type="checkbox"]');
  const count = await switches.count().catch(() => 0);

  if (count > 0) {
    // Wenn nur ein Switch da ist, nehmen wir ihn.
    // Wenn mehrere da sind, später über UI Observer/Label-Kontext verbessern.
    const target = switches.first();

    const checked = await target.isChecked().catch(async () => {
      const attr = await target.getAttribute("aria-checked").catch(() => null);
      return attr === "true";
    });

    if (checked !== desired) {
      await target.click({ timeout: 5000 });
    }

    await page.waitForTimeout(300);

    const checkedAfter = await target.isChecked().catch(async () => {
      const attr = await target.getAttribute("aria-checked").catch(() => null);
      return attr === "true";
    });

    if (checkedAfter !== desired) {
      throw new Error(
        `Switch validation failed. Expected ${desired}, got ${checkedAfter}`
      );
    }

    return {
      success: true,
      strategy: "playwright-role",
      selector: '[role="switch"], input[type="checkbox"] >> first',
      value: String(desired),
    };
  }

  throw new Error(`No checkbox/switch found for ${classified.step}`);
}
export async function executeTableAction(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const stepText = classified.step.toLowerCase();
  const target = classified.targetValue || classified.targetLabel || classified.step;

  if (!target) {
    throw new Error("No target value for table action");
  }

  const escapedTarget = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const targetRegex = new RegExp(escapedTarget, "i");

  /*
    1. Beste Strategie: echte Tabellenzeile per role=row.
  */
  const rowByRole = page.getByRole("row", { name: targetRegex }).first();

  if (await rowByRole.count().catch(() => 0)) {
    await rowByRole.scrollIntoViewIfNeeded().catch(() => {});
    await rowByRole.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-role",
      selector: `getByRole("row", { name: /${escapedTarget}/i })`,
      value: target,
    };
  }

  /*
    2. Fallback: tr mit Datum.
  */
  const tr = page.locator("tr").filter({ hasText: target }).first();

  if (await tr.count().catch(() => 0)) {
    await tr.scrollIntoViewIfNeeded().catch(() => {});
    await tr.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-css",
      selector: `tr:has-text("${target}")`,
      value: target,
    };
  }

  /*
    3. Fallback für MUI/Div-Tabellen:
       row, gridcell, div mit Datum suchen.
  */
  const semanticRow = page
    .locator('[role="row"], [role="gridcell"], div, li')
    .filter({ hasText: target })
    .first();

  if (await semanticRow.count().catch(() => 0)) {
    await semanticRow.scrollIntoViewIfNeeded().catch(() => {});
    await semanticRow.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-css",
      selector: `[role="row"], [role="gridcell"], div, li :has-text("${target}")`,
      value: target,
    };
  }

  /*
    4. Letzter Fallback: Text direkt anklicken.
       Funktioniert, wenn das Datum selbst klickbar ist.
  */
  const textLocator = page.getByText(targetRegex).first();

  if (await textLocator.count().catch(() => 0)) {
    await textLocator.scrollIntoViewIfNeeded().catch(() => {});
    await textLocator.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-role",
      selector: `getByText(/${escapedTarget}/i)`,
      value: target,
    };
  }

  throw new Error(`No table row found containing: ${target}`);
}

export async function executePlaywrightStep(
  page: Page,
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): Promise<ExecutionResult> {
  if (classified.type === "form-fill" || classified.type === "login") {
    return executeFormFill(page, classified);
  }

  if (classified.type === "click" || classified.type === "navigation") {
    return executeClick(page, classified);
  }
  if (classified.type === "table") {
  return executeTableAction(page, classified);
}

  if (classified.type === "time") {
    return executeTime(page, classified, snapshot);
  }

  if (classified.type === "date") {
    return executeDate(page, classified);
  }

  if (
    classified.type === "checkbox" ||
    classified.type === "switch" ||
    classified.type === "radio"
  ) {
    return executeCheckboxOrSwitch(page, classified);
  }

  throw new Error(`No Playwright strategy for classified type: ${classified.type}`);
}