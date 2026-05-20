import { Page } from "playwright";
import { ExecutionResult, Operation, ResolvedTarget, SelectorCandidate, UIElement, UIModel } from "./types.js";

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function locatorFromCandidate(page: Page, candidate: SelectorCandidate) {
  if (candidate.type === "css") {
    return page.locator(candidate.value).first();
  }

  if (candidate.type === "label") {
    return page.getByLabel(new RegExp(escapeRegex(candidate.value), "i")).first();
  }

  if (candidate.type === "role" && candidate.role && candidate.name) {
    return page.getByRole(candidate.role as any, {
      name: new RegExp(escapeRegex(candidate.name), "i")
    }).first();
  }

  if (candidate.type === "text") {
    return page.getByText(new RegExp(escapeRegex(candidate.value), "i")).first();
  }

  return page.locator(candidate.value).first();
}

async function bestLocator(page: Page, element: UIElement) {
  const candidates = [...element.selectorCandidates].sort((a, b) => b.score - a.score);

  for (const candidate of candidates) {
    const locator = await locatorFromCandidate(page, candidate);
    const count = await locator.count().catch(() => 0);

    if (count > 0) {
      return {
        locator,
        selector: `${candidate.type}:${candidate.value}`
      };
    }
  }

  throw new Error(`No executable locator for ${element.uid} (${element.label || element.text})`);
}

async function mutationAwareAction(page: Page, fn: () => Promise<void>) {
  await page.evaluate(() => {
    (window as any).__agentMutationCount = 0;

    const old = (window as any).__agentMutationObserver;
    if (old) old.disconnect();

    const observer = new MutationObserver(() => {
      (window as any).__agentMutationCount++;
      (window as any).__agentLastMutation = Date.now();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true
    });

    (window as any).__agentMutationObserver = observer;
    (window as any).__agentLastMutation = Date.now();
  }).catch(() => {});

  await fn();

  await page.waitForTimeout(150);

  for (let i = 0; i < 10; i++) {
    const stable = await page.evaluate(() => {
      const last = (window as any).__agentLastMutation || 0;
      return Date.now() - last > 250;
    }).catch(() => true);

    if (stable) break;

    await page.waitForTimeout(150);
  }
}

async function fillLocator(locator: any, value: string) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.click({ timeout: 5000 });
  await locator.fill(value, { timeout: 5000 });
}

function parseTime(value: string) {
  const m = value.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return {
    hour: m[1].padStart(2, "0"),
    minute: m[2].padStart(2, "0"),
    full: `${m[1].padStart(2, "0")}:${m[2].padStart(2, "0")}`
  };
}

async function readSpinValues(page: Page) {
  return await page.evaluate(() => {
    return Array.from(document.querySelectorAll("[role='spinbutton'], input[role='spinbutton']")).map((el: any) => {
      if ("value" in el) return el.value || el.getAttribute("aria-valuetext") || "";
      return el.textContent || el.getAttribute("aria-valuetext") || el.getAttribute("aria-valuenow") || "";
    });
  });
}

async function setTime(page: Page, operation: Operation, model: UIModel) {
  if (!operation.value) throw new Error("No time value.");

  const time = parseTime(operation.value);
  if (!time) throw new Error(`Invalid time value: ${operation.value}`);

  const n = `${operation.instruction} ${operation.targetLabel || ""}`.toLowerCase();
  const label = n.includes("start") ? "start" : n.includes("ende") || n.includes("end") ? "ende" : null;

  if (!label) throw new Error("Cannot determine start/end time.");

  const spinbuttons = model.elements.filter((e) => e.kind === "spinbutton");

  if (spinbuttons.length < 2) {
    throw new Error("No spinbuttons found for time field.");
  }

  const hourIndex = label === "start" ? 0 : 2;
  const target = spinbuttons[hourIndex];

  const { locator, selector } = await bestLocator(page, target);

  await locator.click({ timeout: 5000 });
  await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(`${time.hour}${time.minute}`, { delay: 70 });
  await page.keyboard.press("Tab");
  await page.waitForTimeout(500);

  const values = await readSpinValues(page);
  const minuteIndex = label === "start" ? 1 : 3;

  const actualHour = String(values[hourIndex] || "").padStart(2, "0");
  const actualMinute = String(values[minuteIndex] || "").padStart(2, "0");

  if (!actualHour.includes(time.hour) || !actualMinute.includes(time.minute)) {
    throw new Error(`Time not kept. Expected ${time.full}, got ${JSON.stringify(values)}`);
  }

  return {
    success: true,
    strategy: "time-continuous-keyboard",
    selector,
    value: time.full
  } satisfies ExecutionResult;
}

export async function executeOperation(
  page: Page,
  operation: Operation,
  target: ResolvedTarget | null,
  model: UIModel
): Promise<ExecutionResult> {
  if (operation.type === "set-time") {
    return setTime(page, operation, model);
  }

  if (!target) {
    throw new Error(`No target resolved for operation ${operation.type}`);
  }

  const element = target.element;
  const { locator, selector } = await bestLocator(page, element);

  if (operation.type === "fill-text" || operation.type === "fill-password") {
    if (!operation.value) throw new Error("No value for fill operation.");

    await fillLocator(locator, operation.value);

    return {
      success: true,
      strategy: "uid-fill",
      selector,
      value: operation.value
    };
  }

  if (operation.type === "click-link" || operation.type === "click-button" || operation.type === "click-table-row") {
    await mutationAwareAction(page, async () => {
      await locator.scrollIntoViewIfNeeded().catch(() => {});
      await locator.click({ timeout: 5000 });
    });

    return {
      success: true,
      strategy: "uid-click",
      selector,
      value: operation.value
    };
  }

  if (operation.type === "open-dropdown") {
    await mutationAwareAction(page, async () => {
      await locator.scrollIntoViewIfNeeded().catch(() => {});
      await locator.click({ timeout: 5000 });
    });

    return {
      success: true,
      strategy: "uid-open-dropdown",
      selector,
      value: null
    };
  }

  if (operation.type === "select-option") {
    if (!operation.value) throw new Error("No option value.");

    if (element.kind === "select") {
      await locator.selectOption({ label: operation.value }).catch(async () => {
        await locator.selectOption(operation.value!);
      });

      return {
        success: true,
        strategy: "uid-native-select",
        selector,
        value: operation.value
      };
    }

    await mutationAwareAction(page, async () => {
      await locator.scrollIntoViewIfNeeded().catch(() => {});
      await locator.click({ timeout: 5000 });
    });

    return {
      success: true,
      strategy: "uid-option-click",
      selector,
      value: operation.value
    };
  }

  if (operation.type === "set-switch") {
    const desired = operation.value !== "false";

    const checked = await locator.isChecked().catch(async () => {
      const aria = await locator.getAttribute("aria-checked").catch(() => null);
      return aria === "true";
    });

    if (checked !== desired) {
      await locator.click({ timeout: 5000 });
    }

    return {
      success: true,
      strategy: "uid-switch",
      selector,
      value: String(desired)
    };
  }

  throw new Error(`Unsupported operation ${operation.type}`);
}