import { Page } from "playwright";
import { EXPECTED_TEXTS } from "../config.js";

export async function validateFinalState(page: Page) {
  await page.waitForTimeout(1500);

  const bodyText = await page.locator("body").innerText().catch(() => "");
  const lower = bodyText.toLowerCase();

  const expectedTextsFound =
    EXPECTED_TEXTS.length === 0
      ? true
      : EXPECTED_TEXTS.every((text) => lower.includes(text.toLowerCase()));

  const successText =
    lower.includes("erfolg") ||
    lower.includes("erfolgreich") ||
    lower.includes("gespeichert");

  const created =
    lower.includes("testtermin") ||
    lower.includes("terminbeschreibung");

  const success =
    EXPECTED_TEXTS.length > 0
      ? expectedTextsFound
      : successText || created;

  return {
    success,
    expectedTexts: EXPECTED_TEXTS,
    expectedTextsFound,
    successText,
    created,
    url: page.url(),
    bodyTextPreview: bodyText.slice(0, 1800),
  };
}