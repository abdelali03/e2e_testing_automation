import { Stagehand } from "@browserbasehq/stagehand";
import { StagehandAction, StepType, TestStep, UiSnapshot } from "../types.js";
import { APP_URL } from "../config.js";
import { getActivePage, wait } from "../browser/stagehandClient.js";

function normalize(text: string) {
  return text.toLowerCase().trim();
}

function extractTime(text: string) {
  const full = text.match(/(\d{1,2})[:.](\d{2})/);
  if (!full) return null;

  return {
    hour: full[1].padStart(2, "0"),
    minute: full[2].padStart(2, "0"),
    full: `${full[1].padStart(2, "0")}:${full[2].padStart(2, "0")}`,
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

  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return {
      display: `${iso[3]}.${iso[2]}.${iso[1]}`,
      iso: `${iso[1]}-${iso[2]}-${iso[3]}`,
    };
  }

  return null;
}

function extractValue(text: string) {
  const quoted = text.match(/["']([^"']+)["']/);
  if (quoted) return quoted[1];

  const withMatch = text.match(/\bwith\s+(.+)$/i);
  if (withMatch) return withMatch[1].trim();

  const mitMatch = text.match(/\bmit\s+(.+)$/i);
  if (mitMatch) return mitMatch[1].trim();

  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (email) return email[0];

  return null;
}

async function locatorExists(locator: any) {
  const count = await locator.count().catch(() => 0);
  return count > 0;
}

async function typeIntoLocator(locator: any, value: string) {
  const target = locator.first();

  await target.scrollIntoViewIfNeeded?.().catch(() => {});
  await target.click({ timeout: 3000 });

  // 1. Bester Fall: Locator unterstützt fill()
  try {
    await target.fill(value, { timeout: 2500 });
    return true;
  } catch {
    // ignore
  }

  // 2. Zweiter Fall: Locator unterstützt type()
  try {
    await target.type(value, { delay: 30 });
    return true;
  } catch {
    // ignore
  }

  // 3. Fallback: über DOM setzen, ohne target.press()
  try {
    const handle = await target.elementHandle?.();

    if (!handle) return false;

    await handle.evaluate((el: Element, val: string) => {
      const element = el as HTMLElement;

      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.focus();

        const proto =
          element instanceof HTMLInputElement
            ? HTMLInputElement.prototype
            : HTMLTextAreaElement.prototype;

        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

        if (setter) setter.call(element, val);
        else element.value = val;

        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        element.dispatchEvent(new Event("blur", { bubbles: true }));
        element.blur();
        return;
      }

      if (element.isContentEditable) {
        element.focus();
        element.innerText = val;
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        element.dispatchEvent(new Event("blur", { bubbles: true }));
        element.blur();
      }
    }, value);

    return true;
  } catch {
    return false;
  }
}
async function typeIntoSpinbutton(locator: any, value: string) {
  const target = locator.first();

  await target.scrollIntoViewIfNeeded?.().catch(() => {});
  await target.click({ timeout: 3000 });

  /*
    Wichtig:
    Bei MUI/React Spinbuttons KEIN fill().
    fill() kann DOM-Werte ändern, ohne den echten Component-State korrekt zu setzen.
    Wir machen zuerst DOM-selektierten Input-Fallback, danach type().
  */

  try {
    const handle = await target.elementHandle?.();

    if (handle) {
      const ok = await handle.evaluate((el: Element, val: string) => {
        const element = el as HTMLElement;

        if (element instanceof HTMLInputElement) {
          element.focus();

          try {
            element.setSelectionRange(0, element.value.length);
          } catch {
            // ignore
          }

          const setter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value"
          )?.set;

          if (setter) setter.call(element, val);
          else element.value = val;

          element.dispatchEvent(new InputEvent("beforeinput", {
            bubbles: true,
            inputType: "insertText",
            data: val,
          }));

          element.dispatchEvent(new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: val,
          }));

          element.dispatchEvent(new Event("change", { bubbles: true }));
          element.dispatchEvent(new Event("blur", { bubbles: true }));
          element.blur();

          return true;
        }

        /*
          MUI Date/Time Field kann Segmente als contenteditable/span/div darstellen.
          Das ist nicht perfekt, aber besser als fill().
        */
        if (element.isContentEditable || element.getAttribute("role") === "spinbutton") {
          element.focus();
          element.textContent = val;
          element.setAttribute("aria-valuetext", val);
          element.setAttribute("aria-valuenow", String(Number(val)));

          element.dispatchEvent(new InputEvent("beforeinput", {
            bubbles: true,
            inputType: "insertText",
            data: val,
          }));

          element.dispatchEvent(new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: val,
          }));

          element.dispatchEvent(new Event("change", { bubbles: true }));
          element.dispatchEvent(new Event("blur", { bubbles: true }));
          element.blur();

          return true;
        }

        return false;
      }, value);

      if (ok) return true;
    }
  } catch {
    // ignore
  }

  /*
    Falls die Stagehand-Locator-Implementierung type() unterstützt.
    Hier KEIN press(), weil du schon gesehen hast:
    target.press is not a function.
  */
  try {
    await target.click({ timeout: 3000 });
    await target.type(value, { delay: 40 });
    return true;
  } catch {
    return false;
  }
}

async function verifyTimeVisible(page: any, expectedHour: string, expectedMinute: string) {
  await wait(page, 500);

  const result = await page.evaluate(({ expectedHour, expectedMinute }) => {
    const body = document.body.innerText;

    const compact = body
      .replace(/\s+/g, " ")
      .replace(/\n/g, " ")
      .trim();

    const direct =
      compact.includes(`${expectedHour}:${expectedMinute}`) ||
      body.includes(`${expectedHour}:\n${expectedMinute}`) ||
      body.includes(`${expectedHour}:\r\n${expectedMinute}`);

    const spinbuttons = Array.from(
      document.querySelectorAll('[role="spinbutton"], input[role="spinbutton"]')
    ) as HTMLElement[];

    const spinText = spinbuttons
      .map((el) => {
        if (el instanceof HTMLInputElement) return el.value;
        return (
          el.textContent ||
          el.getAttribute("aria-valuetext") ||
          el.getAttribute("aria-valuenow") ||
          ""
        );
      })
      .join(" ");

    const spinOk =
      spinText.includes(expectedHour) &&
      spinText.includes(expectedMinute);

    return {
      ok: direct || spinOk,
      bodyPreview: body.slice(0, 1000),
      spinText,
    };
  }, { expectedHour, expectedMinute }).catch(() => ({
    ok: false,
    bodyPreview: "",
    spinText: "",
  }));

  return result;
}

async function typeIntoSelector(page: any, selector: string, value: string) {
  const locator = page.locator(selector);
  if (!(await locatorExists(locator))) return false;

  try {
    await typeIntoLocator(locator, value);
    await wait(page, 200);
    return true;
  } catch {
    return false;
  }
}

async function setInputValueBySelector(page: any, selector: string, value: string) {
  try {
    if (selector.startsWith("spinbutton-index:")) {
      const index = Number(selector.replace("spinbutton-index:", ""));
      const allSpinbuttons = page.locator("[role='spinbutton'], input[role='spinbutton']");
      const count = await allSpinbuttons.count().catch(() => 0);

      if (Number.isNaN(index) || index < 0 || index >= count) {
        return {
          ok: false,
          reason: `Invalid spinbutton index ${index}, count=${count}`,
        };
      }

      const target = allSpinbuttons.nth(index).first();

      await target.scrollIntoViewIfNeeded?.().catch(() => {});
      await target.click({ timeout: 3000 });

      /*
        Wichtig:
        Bei MUI/React Spinbuttons KEIN fill().
        fill() kann Erfolg melden, obwohl React den Wert nicht übernimmt.
      */
      try {
        await target.type(value, { delay: 60 });

        return {
          ok: true,
          strategy: "spinbutton-type",
          value,
        };
      } catch {
        // ignore
      }

      /*
        Fallback: DOM Events.
        Kann bei React trotzdem scheitern, aber ist besser als fill().
      */
      try {
        const handle = await target.elementHandle?.();

        if (!handle) {
          return {
            ok: false,
            reason: "No element handle for spinbutton",
          };
        }

        const result = await handle.evaluate((el: Element, val: string) => {
          const element = el as HTMLElement;

          if (element instanceof HTMLInputElement) {
            element.focus();

            const setter = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value"
            )?.set;

            if (setter) setter.call(element, val);
            else element.value = val;

            element.dispatchEvent(
              new InputEvent("beforeinput", {
                bubbles: true,
                inputType: "insertText",
                data: val,
              })
            );

            element.dispatchEvent(
              new InputEvent("input", {
                bubbles: true,
                inputType: "insertText",
                data: val,
              })
            );

            element.dispatchEvent(new Event("change", { bubbles: true }));
            element.dispatchEvent(new Event("blur", { bubbles: true }));
            element.blur();

            return {
              ok: true,
              value: element.value,
            };
          }

          element.focus();
          element.textContent = val;
          element.setAttribute("aria-valuenow", String(Number(val)));
          element.setAttribute("aria-valuetext", val);

          element.dispatchEvent(
            new InputEvent("beforeinput", {
              bubbles: true,
              inputType: "insertText",
              data: val,
            })
          );

          element.dispatchEvent(
            new InputEvent("input", {
              bubbles: true,
              inputType: "insertText",
              data: val,
            })
          );

          element.dispatchEvent(new Event("change", { bubbles: true }));
          element.dispatchEvent(new Event("blur", { bubbles: true }));
          element.blur();

          return {
            ok: true,
            value: element.textContent,
          };
        }, value);

        return {
          ok: result.ok,
          strategy: "spinbutton-dom-events",
          value: result.value,
        };
      } catch (err: any) {
        return {
          ok: false,
          reason: err?.message || String(err),
        };
      }
    }

    /*
      Normaler Selector-Fall: inputs, textarea, contenteditable usw.
    */
    const locator = page.locator(selector).first();

    await locator.scrollIntoViewIfNeeded?.().catch(() => {});
    await locator.click({ timeout: 3000 });

    try {
      await locator.fill(value, { timeout: 1500 });

      return {
        ok: true,
        strategy: "locator-fill",
        value,
      };
    } catch {
      // ignore
    }

    try {
      await locator.type(value, { delay: 40 });

      return {
        ok: true,
        strategy: "locator-type",
        value,
      };
    } catch {
      // ignore
    }

    return {
      ok: false,
      reason: "locator supports neither fill nor type",
    };
  } catch (err: any) {
    return {
      ok: false,
      reason: err?.message || String(err),
    };
  }
}

export async function executeNavigationTool(stagehand: Stagehand, step: TestStep) {
  const page = await getActivePage(stagehand);

  const urlMatch = step.instruction.match(/https?:\/\/[^\s]+/i);
  let targetUrl = urlMatch?.[0];

  if (!targetUrl && normalize(step.instruction).includes("login")) {
    targetUrl = APP_URL;
  }

  if (!targetUrl) return null;

  await page.goto(targetUrl, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });

  await wait(page, 500);

  return {
    selector: "navigation-tool",
    description: `Navigate to ${targetUrl}`,
    method: "navigate",
    arguments: [targetUrl],
  } satisfies StagehandAction;
}

export async function executeTimeTool(
  stagehand: Stagehand,
  step: TestStep,
  uiSnapshot?: UiSnapshot
) {
  const page = await getActivePage(stagehand);
  const time = extractTime(step.instruction);

  if (!time) return null;

  const text = normalize(step.instruction);
  const wantedLabel =
    text.includes("start") || text.includes("startzeit")
      ? "start"
      : text.includes("end") || text.includes("ende") || text.includes("endzeit")
        ? "ende"
        : null;

  if (!wantedLabel) return null;

  console.log(`🎯 [Observer Time Tool]: ${wantedLabel} -> ${time.full}`);

  const observedField = uiSnapshot?.timeFields.find(
    (field) => field.label === wantedLabel
  );

  if (!observedField?.hourSelector || !observedField?.minuteSelector) {
    console.log("⚠️ No observed time field found for:", wantedLabel);
    console.log("Observed time fields:", uiSnapshot?.timeFields || []);
    return null;
  }

  const hourSet = await setInputValueBySelector(
    page,
    observedField.hourSelector,
    time.hour
  );

  await wait(page, 300);

  const minuteSet = await setInputValueBySelector(
    page,
    observedField.minuteSelector,
    time.minute
  );

  await wait(page, 1000);

  const verification = await page.evaluate(
    ({ label, hour, minute }) => {
      const body = document.body.innerText;

      const spinbuttons = Array.from(
        document.querySelectorAll("[role='spinbutton'], input[role='spinbutton']")
      ) as HTMLElement[];

      const values = spinbuttons.map((el) => {
        if (el instanceof HTMLInputElement) return el.value;
        return (
          el.textContent ||
          el.getAttribute("aria-valuetext") ||
          el.getAttribute("aria-valuenow") ||
          ""
        );
      });

      const expectedIndex = label === "start" ? 0 : 2;

      const hourOk = values[expectedIndex] === hour || values[expectedIndex]?.includes(hour);
      const minuteOk =
        values[expectedIndex + 1] === minute || values[expectedIndex + 1]?.includes(minute);

      return {
        ok: hourOk && minuteOk,
        values,
        bodyPreview: body.slice(0, 1000),
      };
    },
    {
      label: wantedLabel,
      hour: time.hour,
      minute: time.minute,
    }
  ).catch((err: any) => ({
    ok: false,
    values: [],
    bodyPreview: "",
    error: err?.message || String(err),
  }));

  if (!hourSet.ok || !minuteSet.ok || !verification.ok) {
    console.log("⚠️ Observer Time Tool failed verification");
    console.log("Observed field:", observedField);
    console.log("Set hour:", hourSet);
    console.log("Set minute:", minuteSet);
    console.log("Verification:", verification);
    return null;
  }

  return {
    selector: `${wantedLabel}-time-observer-tool`,
    description: `Set ${wantedLabel} time ${time.full} using UI Observer`,
    method: "type",
    arguments: [time.full],
  } satisfies StagehandAction;
}

export async function executeDateTool(stagehand: Stagehand, step: TestStep) {
  const page = await getActivePage(stagehand);
  const date = extractDate(step.instruction);

  if (!date) return null;

  const ok = await page.evaluate(({ iso, display }) => {
    const inputs = Array.from(document.querySelectorAll("input")) as HTMLInputElement[];

    let best: HTMLInputElement | null = null;
    let bestScore = -1;

    for (const input of inputs) {
      const ctx = [
        input.type,
        input.id,
        input.name,
        input.placeholder,
        input.getAttribute("aria-label"),
        input.parentElement?.innerText,
        input.parentElement?.parentElement?.innerText,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      let score = 0;
      if (input.type === "date") score += 20;
      if (ctx.includes("date")) score += 8;
      if (ctx.includes("datum")) score += 8;

      if (score > bestScore) {
        bestScore = score;
        best = input;
      }
    }

    if (!best || bestScore <= 0) return false;

    const value = best.type === "date" ? iso : display;

    best.focus();

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(best, value);
    else best.value = value;

    best.dispatchEvent(new Event("input", { bubbles: true }));
    best.dispatchEvent(new Event("change", { bubbles: true }));
    best.dispatchEvent(new Event("blur", { bubbles: true }));
    best.blur();

    return true;
  }, date).catch(() => false);

  if (!ok) return null;

  return {
    selector: "date-dom-tool",
    description: `Set date ${date.display}`,
    method: "fill",
    arguments: [date.display],
  } satisfies StagehandAction;
}

export async function executeTableCellTool(stagehand: Stagehand, step: TestStep) {
  const page = await getActivePage(stagehand);
  const value = extractValue(step.instruction) || "terminbeschreibung";

  const directSelectors = [
    "textarea",
    'input[name*="beschreibung" i]',
    'input[name*="description" i]',
    '[contenteditable="true"]',
  ];

  for (const selector of directSelectors) {
    const ok = await typeIntoSelector(page, selector, value);
    if (ok) {
      return {
        selector,
        description: `Set table value ${value}`,
        method: "type",
        arguments: [value],
      } satisfies StagehandAction;
    }
  }

  const clicked = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll("td, [role='cell'], div, span")
    ) as HTMLElement[];

    let best: HTMLElement | null = null;
    let bestScore = -1;

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;

      const context = [
        el.innerText,
        el.textContent,
        el.getAttribute("aria-label"),
        el.parentElement?.innerText,
        el.parentElement?.parentElement?.innerText,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      let score = 0;
      if (context.includes("beschreibung")) score += 12;
      if (context.includes("startzeit")) score += 3;
      if (context.includes("endzeit")) score += 3;
      if (context.includes("pause")) score += 2;
      if (rect.left > window.innerWidth * 0.35) score += 2;

      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (!best || bestScore < 4) return false;

    best.scrollIntoView({ block: "center", inline: "center" });
    best.focus();
    best.click();

    return true;
  }).catch(() => false);

  if (!clicked) return null;

  await wait(page, 200);

  const ok = await page.evaluate((val: string) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return false;

    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      const proto = active instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;

      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(active, val);
      else active.value = val;

      active.dispatchEvent(new Event("input", { bubbles: true }));
      active.dispatchEvent(new Event("change", { bubbles: true }));
      active.dispatchEvent(new Event("blur", { bubbles: true }));
      active.blur();
      return true;
    }

    if (active.isContentEditable) {
      active.innerText = val;
      active.dispatchEvent(new Event("input", { bubbles: true }));
      active.dispatchEvent(new Event("change", { bubbles: true }));
      active.dispatchEvent(new Event("blur", { bubbles: true }));
      active.blur();
      return true;
    }

    return false;
  }, value).catch(() => false);

  if (!ok) return null;

  return {
    selector: "table-cell-tool",
    description: `Set table cell value ${value}`,
    method: "type",
    arguments: [value],
  } satisfies StagehandAction;
}

export async function executeToolByType(
  stagehand: Stagehand,
  step: TestStep,
  type: StepType,
  uiSnapshot?: UiSnapshot
) {
  if (type === "navigation") return executeNavigationTool(stagehand, step);
  if (type === "time") return executeTimeTool(stagehand, step, uiSnapshot);
  if (type === "date") return executeDateTool(stagehand, step);
  if (type === "table-cell") return executeTableCellTool(stagehand, step);

  return null;
}