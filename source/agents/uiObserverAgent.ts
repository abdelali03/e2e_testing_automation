import { Page } from "playwright";
import { UiSnapshot } from "../types.js";

function normalizeText(text: string | null | undefined) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

async function safeText(locator: any) {
  try {
    return await locator.innerText({ timeout: 800 });
  } catch {
    try {
      return await locator.textContent({ timeout: 800 });
    } catch {
      return "";
    }
  }
}

async function safeInputValue(locator: any) {
  try {
    return await locator.inputValue({ timeout: 800 });
  } catch {
    return null;
  }
}

export async function observeUi(page: Page): Promise<UiSnapshot> {
  const snapshot: UiSnapshot = {
    url: page.url(),
    title: await page.title().catch(() => ""),
    visibleTextPreview: "",
    inputs: [],
    buttons: [],
    links: [],
    spinbuttons: [],
    timeFields: [],
  };

  const body = page.locator("body").first();
  snapshot.visibleTextPreview = normalizeText(await safeText(body)).slice(0, 2000);

  const inputs = page.locator("input, textarea, select, [contenteditable='true']");
  const inputCount = Math.min(await inputs.count().catch(() => 0), 80);

  for (let i = 0; i < inputCount; i++) {
    const el = inputs.nth(i);

    snapshot.inputs.push({
      index: i,
      selector: `input-index:${i}`,
      value: await safeInputValue(el),
      placeholder: await el.getAttribute("placeholder").catch(() => null),
      name: await el.getAttribute("name").catch(() => null),
      type: await el.getAttribute("type").catch(() => null),
    });
  }

  const buttons = page.locator("button, [role='button']");
  const buttonCount = Math.min(await buttons.count().catch(() => 0), 80);

  for (let i = 0; i < buttonCount; i++) {
    const el = buttons.nth(i);

    snapshot.buttons.push({
      index: i,
      text: normalizeText(await safeText(el)),
    });
  }

  const links = page.locator("a, [role='link']");
  const linkCount = Math.min(await links.count().catch(() => 0), 80);

  for (let i = 0; i < linkCount; i++) {
    const el = links.nth(i);

    snapshot.links.push({
      index: i,
      text: normalizeText(await safeText(el)),
    });
  }

  const spinbuttons = page.locator("[role='spinbutton'], input[role='spinbutton']");
  const spinCount = Math.min(await spinbuttons.count().catch(() => 0), 20);

  for (let i = 0; i < spinCount; i++) {
    const el = spinbuttons.nth(i);

    snapshot.spinbuttons.push({
      index: i,
      value: await safeInputValue(el),
      text: normalizeText(await safeText(el)),
    });
  }

  if (spinCount >= 4) {
    snapshot.timeFields = [
      {
        label: "start",
        hourIndex: 0,
        minuteIndex: 1,
        hourValue: snapshot.spinbuttons[0]?.value || snapshot.spinbuttons[0]?.text || null,
        minuteValue: snapshot.spinbuttons[1]?.value || snapshot.spinbuttons[1]?.text || null,
      },
      {
        label: "ende",
        hourIndex: 2,
        minuteIndex: 3,
        hourValue: snapshot.spinbuttons[2]?.value || snapshot.spinbuttons[2]?.text || null,
        minuteValue: snapshot.spinbuttons[3]?.value || snapshot.spinbuttons[3]?.text || null,
      },
    ];
  }

  return snapshot;
}

export function printUiSnapshot(snapshot: UiSnapshot) {
  console.log("🔎 UI Snapshot:");
  console.log(
    JSON.stringify(
      {
        url: snapshot.url,
        title: snapshot.title,
        inputs: snapshot.inputs.length,
        buttons: snapshot.buttons.length,
        links: snapshot.links.length,
        spinbuttons: snapshot.spinbuttons,
        timeFields: snapshot.timeFields,
        textPreview: snapshot.visibleTextPreview.slice(0, 500),
      },
      null,
      2
    )
  );
}