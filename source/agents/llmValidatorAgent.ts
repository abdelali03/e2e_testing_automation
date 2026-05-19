import { Page } from "playwright";
import { ClassifiedStep } from "../types.js";
import { askJson } from "../llm.js";

export type LlmValidationResult = {
  success: boolean;
  confidence: number;
  reason: string;
};

export async function validateStepWithLLM(
  page: Page,
  classified: ClassifiedStep
): Promise<LlmValidationResult> {
  const bodyText = await page.locator("body").innerText().catch(() => "");
  const url = page.url();

  const prompt = `
You are validating whether a browser automation step succeeded.

Step:
${classified.step}

Classified target:
${JSON.stringify(classified, null, 2)}

Current URL:
${url}

Visible page text:
${bodyText.slice(0, 4000)}

Return ONLY JSON:
{
  "success": true | false,
  "confidence": number between 0 and 1,
  "reason": "short explanation"
}

Rules:
- Be strict.
- Do not assume success just because the step was attempted.
- Success means the visible page state now reflects the intended result.
`;

  return askJson<LlmValidationResult>(prompt);
}