import { Page } from "playwright";
import {
  ClassifiedStep,
  ExecutionResult,
  UiSnapshot,
} from "../types.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function labelRegex(label: string) {
  const n = normalize(label);

  if (n.includes("e-mail") || n.includes("email")) {
    return /e-mail|email|e-mail-adresse|email-adresse/i;
  }

  if (n.includes("benutzername")) {
    return /benutzername|e-mail|email|username/i;
  }

  if (n.includes("vorname")) {
    return /vorname|first name/i;
  }

  if (n.includes("nachname")) {
    return /nachname|last name/i;
  }

  if (n.includes("passwort wiederholen") || n.includes("repeat password")) {
    return /passwort wiederholen|repeat password/i;
  }

  if (n.includes("passwort") || n.includes("password")) {
    return /passwort|password/i;
  }

  if (n.includes("name des termins") || n.includes("termin name")) {
    return /name des termins|termin name/i;
  }

  if (n.includes("kurzbeschreibung")) {
    return /kurzbeschreibung/i;
  }

  if (n.includes("beschreibung")) {
    return /beschreibung|description/i;
  }

  if (n.includes("erfahrungsstufe")) {
    return /erfahrungsstufe/i;
  }

  if (n.includes("datum")) {
    return /datum|date/i;
  }

  return new RegExp(escapeRegex(label), "i");
}

async function fillAndVerify(locator: any, value: string) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.click({ timeout: 5000 });
  await locator.fill(value, { timeout: 5000 });

  const real = await locator.inputValue().catch(() => null);

  if (real !== null && real !== value) {
    throw new Error(`Fill verification failed. Expected "${value}", got "${real}"`);
  }
}

async function fillByVisibleLabelDom(
  page: Page,
  label: string,
  value: string
): Promise<boolean> {
  return await page.evaluate(
    ({ label, value }) => {
      function norm(s: string | null | undefined) {
        return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
      }

      function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
        const proto =
          el instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;

        const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
        descriptor?.set?.call(el, value);

        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }

      const wanted = norm(label);

      const controls = Array.from(
        document.querySelectorAll("input, textarea, [contenteditable='true']")
      ) as HTMLElement[];

      /*
        1. aria-label / placeholder / name match
      */
      for (const el of controls) {
        const meta = norm(
          [
            el.getAttribute("aria-label"),
            el.getAttribute("placeholder"),
            el.getAttribute("name"),
            el.getAttribute("id"),
            el.getAttribute("data-testid"),
          ].filter(Boolean).join(" ")
        );

        if (meta.includes(wanted) || wanted.includes(meta)) {
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            el.focus();
            setNativeValue(el, value);
            return true;
          }

          if (el.getAttribute("contenteditable") === "true") {
            el.focus();
            el.textContent = value;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            return true;
          }
        }
      }

      /*
        2. Visible label text -> nearest input
      */
      const textEls = Array.from(
        document.querySelectorAll("label, span, p, div")
      ) as HTMLElement[];

      const labelEls = textEls.filter((el) => {
        const text = norm(el.innerText || el.textContent);
        return text === wanted || text.includes(wanted);
      });

      let best: { el: HTMLElement; dist: number } | null = null;

      for (const lab of labelEls) {
        const labRect = lab.getBoundingClientRect();

        if (lab instanceof HTMLLabelElement && lab.htmlFor) {
          const byFor = document.getElementById(lab.htmlFor) as HTMLElement | null;

          if (
            byFor &&
            (byFor instanceof HTMLInputElement ||
              byFor instanceof HTMLTextAreaElement)
          ) {
            byFor.focus();
            setNativeValue(byFor, value);
            return true;
          }
        }

        for (const control of controls) {
          const rect = control.getBoundingClientRect();

          if (rect.width === 0 || rect.height === 0) continue;

          const dx = Math.abs(rect.left - labRect.left);
          const dy = Math.abs(rect.top - labRect.bottom);
          const dist = dx + dy * 2;

          if (!best || dist < best.dist) {
            best = { el: control, dist };
          }
        }
      }

      if (best) {
        const el = best.el;

        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.focus();
          setNativeValue(el, value);
          return true;
        }

        if (el.getAttribute("contenteditable") === "true") {
          el.focus();
          el.textContent = value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          return true;
        }
      }

      return false;
    },
    { label, value }
  );
}

async function getFieldValueByLabel(page: Page, label: string): Promise<string | null> {
  const rx = labelRegex(label);
  const byLabel = page.getByLabel(rx).first();

  if (await byLabel.count().catch(() => 0)) {
    const value = await byLabel.inputValue().catch(() => null);
    if (value !== null) return value;
  }

  return await page.evaluate((label) => {
    function norm(s: string | null | undefined) {
      return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
    }

    const wanted = norm(label);
    const controls = Array.from(
      document.querySelectorAll("input, textarea, [contenteditable='true']")
    ) as HTMLElement[];

    for (const el of controls) {
      const meta = norm(
        [
          el.getAttribute("aria-label"),
          el.getAttribute("placeholder"),
          el.getAttribute("name"),
          el.getAttribute("id"),
          el.getAttribute("data-testid"),
        ].filter(Boolean).join(" ")
      );

      if (meta.includes(wanted) || wanted.includes(meta)) {
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          return el.value || "";
        }

        return el.innerText || el.textContent || "";
      }
    }

    const labelEls = Array.from(document.querySelectorAll("label, span, p, div"))
      .filter((el) => norm((el as HTMLElement).innerText || el.textContent).includes(wanted)) as HTMLElement[];

    let best: { el: HTMLElement; dist: number } | null = null;

    for (const lab of labelEls) {
      const labRect = lab.getBoundingClientRect();

      for (const control of controls) {
        const rect = control.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        const dist =
          Math.abs(rect.left - labRect.left) +
          Math.abs(rect.top - labRect.bottom) * 2;

        if (!best || dist < best.dist) {
          best = { el: control, dist };
        }
      }
    }

    if (!best) return null;

    const el = best.el;

    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      return el.value || "";
    }

    return el.innerText || el.textContent || "";
  }, label);
}

async function fillTextFieldByLabel(
  page: Page,
  label: string,
  value: string
): Promise<ExecutionResult> {
  const rx = labelRegex(label);

  const byLabel = page.getByLabel(rx).first();

  if (await byLabel.count().catch(() => 0)) {
    await fillAndVerify(byLabel, value);

    return {
      success: true,
      strategy: "playwright-label",
      selector: `getByLabel(${rx})`,
      value,
    };
  }

  const domOk = await fillByVisibleLabelDom(page, label, value);

  if (!domOk) {
    throw new Error(`No text field found for label: ${label}`);
  }

  const real = await getFieldValueByLabel(page, label);

  if (real !== value) {
    throw new Error(
      `Field verification failed for "${label}". Expected "${value}", got "${real}"`
    );
  }

  return {
    success: true,
    strategy: "playwright-dom-label",
    selector: `dom-nearest-label(${label})`,
    value,
  };
}

function extractTimeParts(value: string) {
  const match = value.match(/(\d{1,2}):(\d{2})/);

  if (!match) return null;

  return {
    hour: match[1].padStart(2, "0"),
    minute: match[2].padStart(2, "0"),
    full: `${match[1].padStart(2, "0")}:${match[2].padStart(2, "0")}`,
  };
}

function extractDateParts(value: string) {
  const german = value.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);

  if (german) {
    return {
      display: `${german[1].padStart(2, "0")}.${german[2].padStart(2, "0")}.${german[3]}`,
      iso: `${german[3]}-${german[2].padStart(2, "0")}-${german[1].padStart(2, "0")}`,
    };
  }

  const iso = value.match(/(\d{4})-(\d{2})-(\d{2})/);

  if (iso) {
    return {
      display: `${iso[3]}.${iso[2]}.${iso[1]}`,
      iso: `${iso[1]}-${iso[2]}-${iso[3]}`,
    };
  }

  return null;
}

function extractClickTarget(step: string) {
  const known = [
    "Registrieren",
    "ANMELDEN",
    "Anmelden",
    "Passwort vergessen",
    "Zurück zur Anmeldung",
    "Termine",
    "Start",
    "Template",
    "REGISTRIEREN",
    "TERMINE ERSTELLEN",
    "PRÜFEN UND SPEICHERN",
    "Speichern",
  ];

  const n = normalize(step);

  for (const item of known) {
    if (n.includes(normalize(item))) return item;
  }

  const quoted = step.match(/["']([^"']+)["']/)?.[1];
  if (quoted) return quoted;

  return step
    .replace(/\bclick\b/gi, "")
    .replace(/\bthe\b/gi, "")
    .replace(/\bbutton\b/gi, "")
    .replace(/\blink\b/gi, "")
    .replace(/\bor\b/gi, "")
    .trim();
}

async function clickVisible(page: Page, text: string): Promise<ExecutionResult> {
  const safe = escapeRegex(text);

  const link = page.getByRole("link", { name: new RegExp(safe, "i") }).first();

  if (await link.count().catch(() => 0)) {
    await link.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-role",
      selector: `getByRole(link, /${safe}/i)`,
    };
  }

  const button = page.getByRole("button", { name: new RegExp(safe, "i") }).first();

  if (await button.count().catch(() => 0)) {
    await button.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-role",
      selector: `getByRole(button, /${safe}/i)`,
    };
  }

  const textLocator = page.getByText(new RegExp(safe, "i")).first();

  if (await textLocator.count().catch(() => 0)) {
    await textLocator.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-text",
      selector: `getByText(/${safe}/i)`,
    };
  }

  throw new Error(`No visible click target found: ${text}`);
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

async function executeTime(
  page: Page,
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): Promise<ExecutionResult> {
  if (!classified.targetValue) throw new Error("No time value.");

  const time = extractTimeParts(classified.targetValue);
  if (!time) throw new Error(`Invalid time value: ${classified.targetValue}`);

  const n = normalize(classified.step + " " + classified.targetLabel);

  const label =
    n.includes("start") ? "start" :
    n.includes("ende") || n.includes("end") ? "ende" :
    null;

  if (!label) throw new Error(`Cannot determine time label: ${classified.step}`);

  const field = snapshot.timeFields.find((f) => f.label === label);

  if (!field) throw new Error(`No observed time field for ${label}`);

  const spin = page
    .locator("[role='spinbutton'], input[role='spinbutton']")
    .nth(field.hourIndex);

  await spin.click({ timeout: 5000 });
  await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(`${time.hour}${time.minute}`, { delay: 70 });
  await page.keyboard.press("Tab");
  await page.waitForTimeout(500);

  const values = await readSpinbuttonValues(page);
  const hourIndex = label === "start" ? 0 : 2;
  const minuteIndex = label === "start" ? 1 : 3;

  const actualHour = String(values[hourIndex] || "").padStart(2, "0");
  const actualMinute = String(values[minuteIndex] || "").padStart(2, "0");

  if (!actualHour.includes(time.hour) || !actualMinute.includes(time.minute)) {
    throw new Error(
      `Time validation failed. Expected ${time.full}, got ${JSON.stringify(values)}`
    );
  }

  return {
    success: true,
    strategy: "playwright-keyboard",
    selector: `${label}-time-continuous`,
    value: time.full,
  };
}

async function executeDate(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  if (!classified.targetValue) throw new Error("No date value.");

  const date = extractDateParts(classified.targetValue);
  if (!date) throw new Error(`Invalid date: ${classified.targetValue}`);

  const label = classified.targetLabel || "Datum";

  const rx = labelRegex(label);
  const byLabel = page.getByLabel(rx).first();

  if (await byLabel.count().catch(() => 0)) {
    await byLabel.fill(date.iso).catch(async () => {
      await byLabel.fill(date.display);
    });

    return {
      success: true,
      strategy: "playwright-label",
      selector: `getByLabel(${rx})`,
      value: date.display,
    };
  }

  const input = page.locator('input[type="date"], input[name*="date" i], input[name*="datum" i]').first();

  if (await input.count().catch(() => 0)) {
    await input.fill(date.iso);

    return {
      success: true,
      strategy: "playwright-css",
      selector: 'input[type="date"], input[name*="date" i], input[name*="datum" i]',
      value: date.display,
    };
  }

  throw new Error("No date input found.");
}

async function executeDropdown(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const label = classified.targetLabel || "Erfahrungsstufe";
  const value = classified.targetValue;
  const rx = labelRegex(label);

  /*
    Fall A: Option wählen, z.B. Junior.
    Falls Dropdown noch nicht offen ist, erst öffnen.
  */
  if (value) {
    const option = page.getByRole("option", { name: new RegExp(escapeRegex(value), "i") }).first();

    if (await option.count().catch(() => 0)) {
      await option.click({ timeout: 5000 });

      return {
        success: true,
        strategy: "playwright-role",
        selector: `getByRole(option, /${escapeRegex(value)}/i)`,
        value,
      };
    }
  }

  /*
    Fall B: Dropdown/Combobox öffnen.
  */
  const combo = page.getByRole("combobox", { name: rx }).first();

  if (await combo.count().catch(() => 0)) {
    await combo.click({ timeout: 5000 });
    await page.waitForTimeout(300);

    if (value) {
      const option = page.getByRole("option", { name: new RegExp(escapeRegex(value), "i") }).first();

      if (await option.count().catch(() => 0)) {
        await option.click({ timeout: 5000 });

        return {
          success: true,
          strategy: "playwright-role",
          selector: `combobox(${label}) -> option(${value})`,
          value,
        };
      }
    }

    return {
      success: true,
      strategy: "playwright-role",
      selector: `getByRole(combobox, ${label})`,
      value: null,
    };
  }

  const byLabel = page.getByLabel(rx).first();

  if (await byLabel.count().catch(() => 0)) {
    if (value) {
      await byLabel.selectOption({ label: value }).catch(async () => {
        await byLabel.click();
        await page.getByRole("option", { name: new RegExp(escapeRegex(value), "i") }).click();
      });

      return {
        success: true,
        strategy: "playwright-label",
        selector: `getByLabel(${rx})`,
        value,
      };
    }

    await byLabel.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-label",
      selector: `getByLabel(${rx})`,
      value: null,
    };
  }

  const select = page.locator("select").first();

  if (await select.count().catch(() => 0)) {
    if (value) {
      await select.selectOption({ label: value }).catch(async () => {
        await select.selectOption(value);
      });

      return {
        success: true,
        strategy: "playwright-css",
        selector: "select",
        value,
      };
    }

    await select.click();

    return {
      success: true,
      strategy: "playwright-css",
      selector: "select",
      value: null,
    };
  }

  throw new Error(`No dropdown found for label=${label}, value=${value}`);
}

async function executeTable(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const target = classified.targetValue || classified.targetLabel;

  if (!target) throw new Error("No table target.");

  const safe = escapeRegex(target);

  const row = page.getByRole("row", { name: new RegExp(safe, "i") }).first();

  if (await row.count().catch(() => 0)) {
    await row.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-role",
      selector: `getByRole(row, /${safe}/i)`,
      value: target,
    };
  }

  const fallback = page.locator('tr, [role="row"], div, li').filter({ hasText: target }).first();

  if (await fallback.count().catch(() => 0)) {
    await fallback.click({ timeout: 5000 });

    return {
      success: true,
      strategy: "playwright-css",
      selector: `row-containing(${target})`,
      value: target,
    };
  }

  throw new Error(`No table row found containing: ${target}`);
}

async function executeSwitch(
  page: Page,
  classified: ClassifiedStep
): Promise<ExecutionResult> {
  const desired = classified.targetValue !== "false";
  const label = classified.targetLabel || classified.step;
  const rx = labelRegex(label);

  const byLabel = page.getByLabel(rx).first();

  if (await byLabel.count().catch(() => 0)) {
    const checked = await byLabel.isChecked().catch(async () => {
      const aria = await byLabel.getAttribute("aria-checked").catch(() => null);
      return aria === "true";
    });

    if (checked !== desired) {
      await byLabel.click({ timeout: 5000 });
    }

    return {
      success: true,
      strategy: "playwright-label",
      selector: `getByLabel(${rx})`,
      value: String(desired),
    };
  }

  const generic = page.locator('[role="switch"], input[type="checkbox"]').first();

  if (await generic.count().catch(() => 0)) {
    const checked = await generic.isChecked().catch(async () => {
      const aria = await generic.getAttribute("aria-checked").catch(() => null);
      return aria === "true";
    });

    if (checked !== desired) {
      await generic.click({ timeout: 5000 });
    }

    return {
      success: true,
      strategy: "playwright-css",
      selector: '[role="switch"], input[type="checkbox"]',
      value: String(desired),
    };
  }

  throw new Error(`No switch/checkbox found for ${label}`);
}

export async function executeCached(
  page: Page,
  selector: string,
  method: string,
  value?: string | null
) {
  if (!selector) throw new Error("Cached selector is empty.");

  if (
    selector.startsWith("getBy") ||
    selector.startsWith("dom-nearest-label(") ||
    selector.startsWith("click-cell(") ||
    selector.startsWith("keyboard")
  ) {
    throw new Error(`Pseudo cached selector not executable: ${selector}`);
  }

  const locator = page.locator(selector).first();

  if (method === "fill" || method === "type") {
    if (!value) throw new Error("Cached fill has no value.");
    await fillAndVerify(locator, value);
    return;
  }

  if (method === "click") {
    await locator.click({ timeout: 5000 });
    return;
  }

  throw new Error(`Unsupported cache method: ${method}`);
}

export async function executePlaywrightStep(
  page: Page,
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): Promise<ExecutionResult> {
  if (classified.type === "form-fill" || classified.type === "login") {
    if (!classified.targetValue) {
      throw new Error("No target value for form-fill.");
    }

    return fillTextFieldByLabel(
      page,
      classified.targetLabel,
      classified.targetValue
    );
  }

  if (classified.type === "click" || classified.type === "navigation") {
    return clickVisible(page, extractClickTarget(classified.step));
  }

  if (classified.type === "dropdown") {
    return executeDropdown(page, classified);
  }

  if (classified.type === "time") {
    return executeTime(page, classified, snapshot);
  }

  if (classified.type === "date") {
    return executeDate(page, classified);
  }

  if (classified.type === "table") {
    return executeTable(page, classified);
  }

  if (
    classified.type === "switch" ||
    classified.type === "checkbox" ||
    classified.type === "radio"
  ) {
    return executeSwitch(page, classified);
  }

  throw new Error(`No Playwright strategy for type=${classified.type}`);
}

/*
  Export for validator.
*/
export async function readFieldValueByLabelForValidation(
  page: Page,
  label: string
): Promise<string | null> {
  return getFieldValueByLabel(page, label);
}