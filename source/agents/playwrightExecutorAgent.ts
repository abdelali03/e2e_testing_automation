import { Page } from "playwright";
import { StepType, TestStep, UiSnapshot } from "../types.js";

function normalize(text: string) {
  return text.toLowerCase().trim();
}

function extractTime(text: string) {
  const match = text.match(/(\d{1,2})[:.](\d{2})/);
  if (!match) return null;

  return {
    hour: match[1].padStart(2, "0"),
    minute: match[2].padStart(2, "0"),
    full: `${match[1].padStart(2, "0")}:${match[2].padStart(2, "0")}`,
  };
}

function extractDate(text: string) {
  const german = text.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (german) {
    return {
      display: `${german[1].padStart(2, "0")}.${german[2].padStart(2, "0")}.${german[3]}`,
      iso: `${german[3]}-${german[2].padStart(2, "0")}-${german[1].padStart(2, "0")}`,
    };
  }

  return null;
}

function extractValue(text: string) {
  const quoted = text.match(/["']([^"']+)["']/);
  if (quoted) return quoted[1];

  const withMatch = text.match(/\bwith\s+(.+)$/i);
  if (withMatch) return withMatch[1].trim();

  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (email) return email[0];

  return null;
}

async function locatorExists(page: Page, selector: string) {
  return (await page.locator(selector).count().catch(() => 0)) > 0;
}

async function fillFirstExisting(page: Page, selectors: string[], value: string) {
  for (const selector of selectors) {
    if (!(await locatorExists(page, selector))) continue;

    const locator = page.locator(selector).first();
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    await locator.click({ timeout: 3000 });
    await locator.fill(value, { timeout: 3000 });

    return selector;
  }

  return null;
}

export async function executeCached(page: Page, selector: string, method: string, value?: string) {
  const locator = page.locator(selector).first();

  if (method === "fill" || method === "type") {
    if (!value) throw new Error("Cached fill/type has no value");
    await locator.fill(value);
    return;
  }

  await locator.click();
}

export async function executeFormFill(page: Page, step: TestStep) {
  const text = normalize(step.instruction);
  const value = extractValue(step.instruction);

  if (!value) return null;

  if (text.includes("username") || text.includes("email") || text.includes("e-mail")) {
    const selector = await fillFirstExisting(page, [
      'input[type="email"]',
      'input[name*="email" i]',
      'input[name*="mail" i]',
      'input[name*="user" i]',
      'input[placeholder*="mail" i]',
      'input[placeholder*="email" i]',
      'input'
    ], value);

    if (selector) return { selector, method: "fill", value };
  }

  if (text.includes("password") || text.includes("passwort")) {
    const isRepeat = text.includes("repeat") || text.includes("wiederholen");
    const passwords = page.locator('input[type="password"]');
    const count = await passwords.count().catch(() => 0);

    if (count > 0) {
      const index = isRepeat && count > 1 ? 1 : 0;
      await passwords.nth(index).fill(value);

      return {
        selector: `input[type="password"] >> nth=${index}`,
        method: "fill",
        value,
      };
    }
  }

  if (text.includes("name des termins")) {
    const selector = await fillFirstExisting(page, [
      '[data-testid="appointment-name"]',
      'input[name*="name" i]',
      'input[placeholder*="name" i]',
      'input'
    ], value);

    if (selector) return { selector, method: "fill", value };
  }

  if (text.includes("kurzbeschreibung") || text.includes("beschreibung")) {
    const selector = await fillFirstExisting(page, [
      '[data-testid="appointment-description"]',
      'textarea',
      'input[name*="beschreibung" i]',
      'input[name*="description" i]',
      'input[placeholder*="beschreibung" i]',
      '[contenteditable="true"]'
    ], value);

    if (selector) return { selector, method: "fill", value };
  }

  return null;
}

export async function executeClick(page: Page, step: TestStep) {
  const text = normalize(step.instruction);

  const candidates: Array<{ selector: string; name?: string }> = [];

  if (text.includes("anmelden") || text.includes("login")) {
    candidates.push(
      { selector: '[data-testid="login-submit"]' },
      { selector: 'button:has-text("ANMELDEN")' },
      { selector: 'button:has-text("Anmelden")' }
    );
  }

  if (text.includes("termine")) {
    candidates.push(
      { selector: '[data-testid="nav-termine"]' },
      { selector: 'text=Termine' },
      { selector: 'button:has-text("Termine")' },
      { selector: 'a:has-text("Termine")' }
    );
  }

  if (text.includes("termin erstellen")) {
    candidates.push(
      { selector: '[data-testid="appointment-create"]' },
      { selector: 'button:has-text("TERMINE ERSTELLEN")' },
      { selector: 'button:has-text("Termin erstellen")' },
      { selector: 'text=TERMINE ERSTELLEN' }
    );
  }

  for (const candidate of candidates) {
    const count = await page.locator(candidate.selector).count().catch(() => 0);
    if (count > 0) {
      await page.locator(candidate.selector).first().click({ timeout: 5000 });
      return {
        selector: candidate.selector,
        method: "click",
      };
    }
  }

  throw new Error(`No click target found for step: ${step.instruction}`);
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

async function setSpinbuttonWithKeyboard(
  page: Page,
  index: number,
  targetValue: string,
  maxValue: number
) {
  const spin = page.locator("[role='spinbutton'], input[role='spinbutton']").nth(index);

  const beforeValues = await readSpinbuttonValues(page);
  const currentValue = toNumber(beforeValues[index]);
  const targetNumber = toNumber(targetValue);

  await spin.scrollIntoViewIfNeeded().catch(() => {});
  await spin.click({ timeout: 5000 });
  await page.waitForTimeout(150);

  /*
    MUI/React Spinbuttons akzeptieren direkte Texteingabe oft nicht.
    Deshalb nutzen wir echte Spinbutton-Interaktion über ArrowUp/ArrowDown.
  */
  let diff = targetNumber - currentValue;

  // Falls ein kleinerer Weg über Wrap-around möglich ist, optional nutzen.
  // Für Stunden meistens 0-23, Minuten 0-59.
  const upDistance = (targetNumber - currentValue + (maxValue + 1)) % (maxValue + 1);
  const downDistance = (currentValue - targetNumber + (maxValue + 1)) % (maxValue + 1);

  const direction = upDistance <= downDistance ? "ArrowUp" : "ArrowDown";
  const steps = Math.min(upDistance, downDistance);

  for (let i = 0; i < steps; i++) {
    await page.keyboard.press(direction);
    await page.waitForTimeout(60);
  }

  await page.keyboard.press("Tab");
  await page.waitForTimeout(250);

  const afterValues = await readSpinbuttonValues(page);
  const after = String(afterValues[index] || "").padStart(2, "0");

  if (!after.includes(targetValue)) {
    throw new Error(
      `Spinbutton ${index} did not keep value. Expected ${targetValue}, before=${JSON.stringify(
        beforeValues
      )}, after=${JSON.stringify(afterValues)}`
    );
  }
}


export async function executeTime(page: Page, step: TestStep, snapshot: UiSnapshot) {
  const time = extractTime(step.instruction);
  if (!time) return null;

  const text = normalize(step.instruction);

  const label =
    text.includes("start") || text.includes("startzeit")
      ? "start"
      : text.includes("end") || text.includes("ende") || text.includes("endzeit")
        ? "ende"
        : null;

  if (!label) return null;

  const testIdPrefix = label === "start" ? "appointment-start" : "appointment-end";

  const testIdHour = `[data-testid="${testIdPrefix}-hour"]`;
  const testIdMinute = `[data-testid="${testIdPrefix}-minute"]`;

  if (await locatorExists(page, testIdHour)) {
    await page.locator(testIdHour).fill(time.hour);
    await page.locator(testIdMinute).fill(time.minute);

    return {
      selector: `${testIdPrefix}-testid`,
      method: "fill",
      value: time.full,
    };
  }

  const field = snapshot.timeFields.find((f) => f.label === label);

  if (!field) {
    throw new Error(`No observed time field for ${label}`);
  }

await setSpinbuttonWithKeyboard(page, field.hourIndex, time.hour, 23);
await setSpinbuttonWithKeyboard(page, field.minuteIndex, time.minute, 59);

  await page.waitForTimeout(800);

  const values = await readSpinbuttonValues(page);
  const expectedIndex = label === "start" ? 0 : 2;

  const hourOk =
    values[expectedIndex] === time.hour ||
    values[expectedIndex]?.includes(time.hour);

  const minuteOk =
    values[expectedIndex + 1] === time.minute ||
    values[expectedIndex + 1]?.includes(time.minute);

  if (!hourOk || !minuteOk) {
    throw new Error(
      `Time verification failed for ${label}. Expected ${time.full}, got ${JSON.stringify(values)}`
    );
  }

  return {
    selector: `${label}-spinbutton-keyboard`,
    method: "keyboard",
    value: time.full,
  };
}

export async function executeDate(page: Page, step: TestStep) {
  const date = extractDate(step.instruction);
  if (!date) return null;

  const selector = await fillFirstExisting(page, [
    '[data-testid="appointment-date"]',
    'input[type="date"]',
    'input[name*="date" i]',
    'input[name*="datum" i]',
    'input[placeholder*="datum" i]',
  ], date.iso);

  if (selector) {
    return {
      selector,
      method: "fill",
      value: date.display,
    };
  }

  throw new Error("No date input found");
}

export async function executePlaywrightStep(
  page: Page,
  step: TestStep,
  type: StepType,
  snapshot: UiSnapshot
) {
  if (type === "form-fill" || type === "login") {
    return executeFormFill(page, step);
  }

  if (type === "click" || type === "navigation") {
    return executeClick(page, step);
  }

  if (type === "time") {
    return executeTime(page, step, snapshot);
  }

  if (type === "date") {
    return executeDate(page, step);
  }

  return null;
}