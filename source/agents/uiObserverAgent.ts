import { Page } from "playwright";
import { UiElement, UiSnapshot } from "../types.js";

function clean(text: string | null | undefined) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

async function safeText(locator: any) {
  try {
    return clean(await locator.innerText({ timeout: 500 }));
  } catch {
    try {
      return clean(await locator.textContent({ timeout: 500 }));
    } catch {
      return "";
    }
  }
}

async function safeValue(locator: any) {
  try {
    return await locator.inputValue({ timeout: 500 });
  } catch {
    return null;
  }
}

async function buildElements(
  page: Page,
  selector: string,
  kind: string
): Promise<UiElement[]> {
  const locator = page.locator(selector);
  const count = Math.min(await locator.count().catch(() => 0), 100);
  const result: UiElement[] = [];

  for (let i = 0; i < count; i++) {
    const el = locator.nth(i);

    const text = await safeText(el);
    const role = await el.getAttribute("role").catch(() => null);
    const ariaLabel = await el.getAttribute("aria-label").catch(() => null);
    const title = await el.getAttribute("title").catch(() => null);
    const testId = await el.getAttribute("data-testid").catch(() => null);
    const name = await el.getAttribute("name").catch(() => null);
    const placeholder = await el.getAttribute("placeholder").catch(() => null);
    const type = await el.getAttribute("type").catch(() => null);
    const disabledAttr = await el.getAttribute("disabled").catch(() => null);
    const ariaDisabled = await el.getAttribute("aria-disabled").catch(() => null);
    const hasSvg = (await el.locator("svg").count().catch(() => 0)) > 0;

    result.push({
      index: i,
      kind,
      selector: `${kind}-index:${i}`,
      role,
      text,
      value: await safeValue(el),
      label: ariaLabel,
      placeholder,
      name,
      type,
      testId,
      title,
      disabled: disabledAttr !== null || ariaDisabled === "true",
      hasSvg,
    } as any);
  }

  return result;
}

export async function observeUi(page: Page): Promise<UiSnapshot> {
  const body = page.locator("body").first();

  const inputs = await buildElements(
    page,
    "input, textarea, select, [contenteditable='true']",
    "input"
  );

  const buttons = await buildElements(
    page,
    "button, [role='button']",
    "button"
  );

  const links = await buildElements(page, "a, [role='link']", "link");
  const selects = await buildElements(page, "select, [role='combobox']", "select");

  const checkboxes = await buildElements(
    page,
    "input[type='checkbox'], [role='checkbox']",
    "checkbox"
  );

  const radios = await buildElements(
    page,
    "input[type='radio'], [role='radio']",
    "radio"
  );

  const switches = await buildElements(page, "[role='switch']", "switch");

  const spinbuttons = await buildElements(
    page,
    "[role='spinbutton'], input[role='spinbutton']",
    "spinbutton"
  );

  const dialogs = await buildElements(page, "[role='dialog'], dialog", "dialog");

  const tables = await buildElements(
    page,
    "table, [role='table'], [role='grid']",
    "table"
  );

  const timeFields: UiSnapshot["timeFields"] = [];

  if (spinbuttons.length >= 4) {
    timeFields.push({
      label: "start",
      hourIndex: 0,
      minuteIndex: 1,
      hourValue: spinbuttons[0]?.value || spinbuttons[0]?.text || null,
      minuteValue: spinbuttons[1]?.value || spinbuttons[1]?.text || null,
    });

    timeFields.push({
      label: "ende",
      hourIndex: 2,
      minuteIndex: 3,
      hourValue: spinbuttons[2]?.value || spinbuttons[2]?.text || null,
      minuteValue: spinbuttons[3]?.value || spinbuttons[3]?.text || null,
    });
  }

  return {
    url: page.url(),
    title: await page.title().catch(() => ""),
    visibleTextPreview: clean(await safeText(body)).slice(0, 2500),

    inputs,
    buttons,
    links,
    selects,
    checkboxes,
    radios,
    switches,
    spinbuttons,
    dialogs,
    tables,
    timeFields,
  };
}

export function printUiSnapshot(snapshot: UiSnapshot) {
  console.log("🔎 UI Snapshot:");
  console.log(
    JSON.stringify(
      {
        url: snapshot.url,
        title: snapshot.title,
        inputs: snapshot.inputs.length,
        buttons: snapshot.buttons.map((b: any) => ({
          index: b.index,
          text: b.text,
          ariaLabel: b.label,
          title: b.title,
          testId: b.testId,
          hasSvg: b.hasSvg,
          disabled: b.disabled,
        })),
        links: snapshot.links.length,
        selects: snapshot.selects.length,
        checkboxes: snapshot.checkboxes.length,
        radios: snapshot.radios.length,
        switches: snapshot.switches.length,
        spinbuttons: snapshot.spinbuttons,
        timeFields: snapshot.timeFields,
        textPreview: snapshot.visibleTextPreview.slice(0, 900),
      },
      null,
      2
    )
  );
}