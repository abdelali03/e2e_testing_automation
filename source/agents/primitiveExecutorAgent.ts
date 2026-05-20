import { Page } from "playwright";
import {
  ActionPlan,
  ClassifiedStep,
  ExecutionResult,
  PrimitiveAction,
  UiSnapshot,
} from "../types.js";
import { executePlaywrightStep } from "./playwrightExecutorAgent.js";

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function bodyContains(page: Page, value: string) {
  const body = await page.locator("body").innerText().catch(() => "");
  return body.toLowerCase().includes(value.toLowerCase());
}

async function inputContains(page: Page, value: string) {
  const values = await page
    .evaluate(() => {
      return Array.from(
        document.querySelectorAll("input, textarea, [contenteditable='true']")
      ).map((el: any) => {
        if ("value" in el) return el.value || "";
        return el.innerText || el.textContent || "";
      });
    })
    .catch(() => []);

  return values.some((v) =>
    String(v || "").toLowerCase().includes(value.toLowerCase())
  );
}

async function getActiveEditorInfo(page: Page) {
  return await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;

    if (!active) {
      return {
        hasEditor: false,
        tag: null,
        role: null,
        value: null,
        text: null,
      };
    }

    const tag = active.tagName.toLowerCase();
    const role = active.getAttribute("role");
    const isInput =
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement;

    const isContentEditable =
      active.getAttribute("contenteditable") === "true" ||
      (active as any).isContentEditable === true;

    return {
      hasEditor:
        isInput ||
        isContentEditable ||
        role === "textbox" ||
        tag === "input" ||
        tag === "textarea",
      tag,
      role,
      value: isInput ? (active as HTMLInputElement).value : null,
      text: active.innerText || active.textContent || null,
    };
  });
}

async function getAllEditorValues(page: Page) {
  return await page.evaluate(() => {
    return Array.from(
      document.querySelectorAll("input, textarea, [contenteditable='true'], [role='textbox']")
    ).map((el: any, index) => ({
      index,
      tag: el.tagName?.toLowerCase?.() || "",
      role: el.getAttribute?.("role") || null,
      ariaLabel: el.getAttribute?.("aria-label") || null,
      placeholder: el.getAttribute?.("placeholder") || null,
      value: "value" in el ? el.value || "" : "",
      text: el.innerText || el.textContent || "",
      rect: (() => {
        const r = el.getBoundingClientRect();
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
        };
      })(),
    }));
  });
}

async function clickCellByHeaderRobust(
  page: Page,
  columnHeader: string,
  rowText?: string | null,
  offsetX = 0,
  offsetY = 45
) {
  const header = page.getByText(new RegExp(escapeRegex(columnHeader), "i")).first();

  if (!(await header.count().catch(() => 0))) {
    throw new Error(`Column header not found: ${columnHeader}`);
  }

  const headerBox = await header.boundingBox().catch(() => null);

  if (!headerBox) {
    throw new Error(`Column header has no bounding box: ${columnHeader}`);
  }

  let y = headerBox.y + headerBox.height + offsetY;

  if (rowText) {
    const row = page.getByText(new RegExp(escapeRegex(rowText), "i")).first();
    const rowBox = await row.boundingBox().catch(() => null);

    if (rowBox) {
      y = rowBox.y + rowBox.height / 2;
    }
  }

  const x = headerBox.x + headerBox.width / 2 + offsetX;

  async function tryActivate(method: string) {
    if (method === "single") {
      await page.mouse.click(x, y);
    }

    if (method === "double") {
      await page.mouse.dblclick(x, y);
    }

    await page.waitForTimeout(250);

    let info = await getActiveEditorInfo(page);

    if (info.hasEditor) {
      return { selector: `click-cell(${columnHeader})@${Math.round(x)},${Math.round(y)}:${method}`, active: info };
    }

    if (method === "single-enter") {
      await page.mouse.click(x, y);
      await page.waitForTimeout(120);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(250);
    }

    if (method === "single-f2") {
      await page.mouse.click(x, y);
      await page.waitForTimeout(120);
      await page.keyboard.press("F2");
      await page.waitForTimeout(250);
    }

    info = await getActiveEditorInfo(page);

    if (info.hasEditor) {
      return { selector: `click-cell(${columnHeader})@${Math.round(x)},${Math.round(y)}:${method}`, active: info };
    }

    return null;
  }

  const methods = ["single", "double", "single-enter", "single-f2"];

  for (const method of methods) {
    const result = await tryActivate(method);
    if (result) return result;
  }

  /*
    Last fallback:
    click still returns a selector, but with warning.
    keyboard-type will later fail validation if it did not work.
  */
  await page.mouse.click(x, y);

  return {
    selector: `click-cell(${columnHeader})@${Math.round(x)},${Math.round(y)}:no-editor`,
    active: await getActiveEditorInfo(page),
  };
}

async function typeIntoActiveEditor(page: Page, value: string, clearFirst = true) {
  const activeBefore = await getActiveEditorInfo(page);

  if (!activeBefore.hasEditor) {
    throw new Error(
      `No active editable element before typing. active=${JSON.stringify(activeBefore)}`
    );
  }

  if (clearFirst) {
    await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
    await page.keyboard.press("Backspace").catch(() => {});
  }

  await page.keyboard.type(value, { delay: 45 });
  await page.waitForTimeout(250);

  const activeAfter = await getActiveEditorInfo(page);

  const valueVisibleInActive =
    String(activeAfter.value || activeAfter.text || "")
      .toLowerCase()
      .includes(value.toLowerCase());

  if (!valueVisibleInActive) {
    const allEditors = await getAllEditorValues(page);

    const anyEditorHasValue = allEditors.some((e) =>
      `${e.value} ${e.text}`.toLowerCase().includes(value.toLowerCase())
    );

    if (!anyEditorHasValue) {
      throw new Error(
        `Typed value not found in active/editor values. active=${JSON.stringify(
          activeAfter
        )}, editors=${JSON.stringify(allEditors.slice(0, 12))}`
      );
    }
  }
}

async function commitEditor(page: Page, strategy: "enter" | "tab" | "blur" = "enter") {
  if (strategy === "enter") {
    await page.keyboard.press("Enter");
  } else if (strategy === "tab") {
    await page.keyboard.press("Tab");
  } else {
    await page.mouse.click(5, 5);
  }

  await page.waitForTimeout(500);
}

async function executePrimitive(
  page: Page,
  action: PrimitiveAction,
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): Promise<{ selector?: string; value?: string | null }> {
  switch (action.type) {
    case "click-selector": {
      const locator = page.locator(action.selector).first();

      if (!(await locator.count().catch(() => 0))) {
        throw new Error(`click-selector not found: ${action.selector}`);
      }

      await locator.scrollIntoViewIfNeeded().catch(() => {});
      await locator.click({ timeout: 5000 });

      return { selector: action.selector };
    }

    case "click-text": {
      const regex = new RegExp(escapeRegex(action.text), "i");
      const locator = action.exact
        ? page.getByText(action.text, { exact: true }).first()
        : page.getByText(regex).first();

      if (!(await locator.count().catch(() => 0))) {
        throw new Error(`click-text not found: ${action.text}`);
      }

      await locator.scrollIntoViewIfNeeded().catch(() => {});
      await locator.click({ timeout: 5000 });

      return { selector: `getByText(${action.text})` };
    }

    case "click-near-text": {
      const locator = page.getByText(new RegExp(escapeRegex(action.text), "i")).first();

      if (!(await locator.count().catch(() => 0))) {
        throw new Error(`click-near-text base text not found: ${action.text}`);
      }

      const box = await locator.boundingBox().catch(() => null);

      if (!box) {
        throw new Error(`click-near-text no bounding box: ${action.text}`);
      }

      const x = box.x + box.width / 2 + (action.offsetX || 0);
      const y = box.y + box.height / 2 + (action.offsetY || 0);

      await page.mouse.click(x, y);
      await page.waitForTimeout(250);

      return {
        selector: `click-near-text(${action.text})@${Math.round(x)},${Math.round(y)}`,
      };
    }

    case "click-row-containing": {
      const regex = new RegExp(escapeRegex(action.text), "i");
      const row = page.getByRole("row", { name: regex }).first();

      if (await row.count().catch(() => 0)) {
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await row.click({ timeout: 5000 });
        return { selector: `getByRole(row, ${action.text})` };
      }

      const fallback = page
        .locator('tr, [role="row"], [role="gridcell"], div, li')
        .filter({ hasText: action.text })
        .first();

      if (!(await fallback.count().catch(() => 0))) {
        throw new Error(`No row containing: ${action.text}`);
      }

      await fallback.scrollIntoViewIfNeeded().catch(() => {});
      await fallback.click({ timeout: 5000 });

      return { selector: `row-containing(${action.text})` };
    }

    case "click-cell": {
      const result = await clickCellByHeaderRobust(
        page,
        action.columnHeader,
        action.rowText,
        action.offsetX || 0,
        action.offsetY ?? 45
      );

      return {
        selector: result.selector,
      };
    }

    case "fill-selector": {
      const locator = page.locator(action.selector).first();

      if (!(await locator.count().catch(() => 0))) {
        throw new Error(`fill-selector not found: ${action.selector}`);
      }

      await locator.scrollIntoViewIfNeeded().catch(() => {});
      await locator.click({ timeout: 5000 });

      if (action.clear !== false) {
        await locator.fill(action.value, { timeout: 5000 }).catch(async () => {
          await typeIntoActiveEditor(page, action.value, true);
        });
      } else {
        await page.keyboard.type(action.value, { delay: 40 });
      }

      return {
        selector: action.selector,
        value: action.value,
      };
    }

    case "keyboard-type": {
      await typeIntoActiveEditor(page, action.value, action.clearFirst !== false);
      return {
        selector: "keyboard-active-editor",
        value: action.value,
      };
    }

    case "press": {
      await page.keyboard.press(action.key);
      await page.waitForTimeout(250);
      return {
        selector: `press(${action.key})`,
      };
    }

    case "set-time": {
      if (action.label === "unknown") {
        throw new Error("set-time label is unknown");
      }

      const cloned: ClassifiedStep = {
        ...classified,
        type: "time",
        targetValue: action.value,
        targetLabel:
          action.label === "start"
            ? "Set Start time"
            : action.label === "ende"
              ? "Set Ende time"
              : classified.targetLabel,
      };

      const result = await executePlaywrightStep(page, cloned, snapshot);

      return {
        selector: result.selector,
        value: action.value,
      };
    }

    case "set-checkbox": {
      const labelRegex = action.label
        ? new RegExp(escapeRegex(action.label), "i")
        : /switch|checkbox|öffentlich|oeffentlich/i;

      const byLabel = page.getByLabel(labelRegex).first();

      if (await byLabel.count().catch(() => 0)) {
        const checked = await byLabel.isChecked().catch(async () => {
          const attr = await byLabel.getAttribute("aria-checked").catch(() => null);
          return attr === "true";
        });

        if (checked !== action.value) {
          await byLabel.click({ timeout: 5000 });
        }

        return {
          selector: `getByLabel(${labelRegex})`,
          value: String(action.value),
        };
      }

      const generic = page.locator('[role="switch"], input[type="checkbox"]').first();

      if (await generic.count().catch(() => 0)) {
        const checked = await generic.isChecked().catch(async () => {
          const attr = await generic.getAttribute("aria-checked").catch(() => null);
          return attr === "true";
        });

        if (checked !== action.value) {
          await generic.click({ timeout: 5000 });
        }

        return {
          selector: '[role="switch"], input[type="checkbox"]',
          value: String(action.value),
        };
      }

      throw new Error(`No checkbox/switch found for label=${action.label}`);
    }

    case "select-option": {
      if (action.selector) {
        const locator = page.locator(action.selector).first();

        await locator.selectOption({ label: action.value }).catch(async () => {
          await locator.click();
          await page
            .getByRole("option", {
              name: new RegExp(escapeRegex(action.value), "i"),
            })
            .click();
        });

        return {
          selector: action.selector,
          value: action.value,
        };
      }

      if (action.label) {
        const byLabel = page
          .getByLabel(new RegExp(escapeRegex(action.label), "i"))
          .first();

        if (await byLabel.count().catch(() => 0)) {
          await byLabel.selectOption({ label: action.value }).catch(async () => {
            await byLabel.click();
            await page
              .getByRole("option", {
                name: new RegExp(escapeRegex(action.value), "i"),
              })
              .click();
          });

          return {
            selector: `getByLabel(${action.label})`,
            value: action.value,
          };
        }
      }

      throw new Error(`select-option target not found: ${action.label || action.selector}`);
    }

    case "wait": {
      await page.waitForTimeout(action.ms);
      return {
        selector: `wait(${action.ms})`,
      };
    }

    default:
      throw new Error(`Unsupported primitive action: ${(action as any).type}`);
  }
}

async function validateActionPlanResult(page: Page, plan: ActionPlan) {
  const validation = plan.validation;

  if (!validation || validation.type === "none") {
    return {
      success: true,
      method: "plan-validation-none",
    };
  }

  if (validation.type === "text-or-input-contains") {
    const value = validation.value;

    if (!value) {
      return {
        success: false,
        reason: "No validation value",
      };
    }

    /*
      First try before commit is sometimes in active editor.
    */
    const inBody = await bodyContains(page, value);
    const inInput = await inputContains(page, value);

    return {
      success: inBody || inInput,
      method: "plan-text-or-input-contains",
      expected: value,
    };
  }

  return {
    success: true,
    method: "plan-validation-deferred",
  };
}

export async function executeActionPlan(
  page: Page,
  plan: ActionPlan,
  classified: ClassifiedStep,
  snapshot: UiSnapshot
): Promise<ExecutionResult> {
  if (!plan.actions.length) {
    throw new Error("Action plan contains no actions");
  }

  let lastSelector = "";
  let lastValue: string | null = null;

  for (const action of plan.actions) {
    const result = await executePrimitive(page, action, classified, snapshot);
    lastSelector = result.selector || lastSelector;
    lastValue = result.value ?? lastValue;
  }

  await page.waitForTimeout(500);

  const validation = await validateActionPlanResult(page, plan);

  if (!validation.success) {
    /*
      Smart commit fallback:
      If value might be in active editor but not committed, try Enter, then Tab, then blur.
    */
    if (
      plan.validation?.type === "text-or-input-contains" &&
      plan.validation.value
    ) {
      const value = plan.validation.value;

      for (const key of ["Enter", "Tab"]) {
        await page.keyboard.press(key);
        await page.waitForTimeout(600);

        const ok = (await bodyContains(page, value)) || (await inputContains(page, value));

        if (ok) {
          return {
            success: true,
            strategy: "playwright-keyboard",
            selector: `${lastSelector}:commit-${key}`,
            value: lastValue,
          };
        }
      }

      await page.mouse.click(5, 5);
      await page.waitForTimeout(600);

      const ok = (await bodyContains(page, value)) || (await inputContains(page, value));

      if (ok) {
        return {
          success: true,
          strategy: "playwright-keyboard",
          selector: `${lastSelector}:commit-blur`,
          value: lastValue,
        };
      }
    }

    throw new Error(`Action plan validation failed: ${JSON.stringify(validation)}`);
  }

  return {
    success: true,
    strategy: "playwright-css",
    selector: lastSelector || "action-plan",
    value: lastValue,
  };
}