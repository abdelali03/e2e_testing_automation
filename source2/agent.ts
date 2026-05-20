import "dotenv/config";

import { DEBUG_UI_MODEL, EXPECTED_TEXTS, MAX_ATTEMPTS, USE_STAGEHAND_DISCOVERY, validateEnv } from "./config.js";
import { createRuntime } from "./runtime.js";
import { buildUIModel, printUIModel } from "./uiModel.js";
import { interpretStep } from "./intentInterpreterAgent.js";
import { resolveTarget } from "./targetResolver.js";
import { executeOperation } from "./executor.js";
import { validateFinalState, validateOperation } from "./validator.js";
import { stagehandDiscoverTarget } from "./stagehandDiscoveryAgent.js";
import { scenarioName, steps } from "./scenario.js";
import { Operation, ResolvedTarget } from "./types.js";

validateEnv();

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runStep(args: {
  runtime: Awaited<ReturnType<typeof createRuntime>>;
  operation: Operation;
  context: {
    lastDropdownLabel?: string | null;
  };
}) {
  const { runtime, operation } = args;
  const page = runtime.page;
  const beforeUrl = page.url();

  let model = await buildUIModel(page);

  if (DEBUG_UI_MODEL) {
    printUIModel(model);
  }

  let target: ResolvedTarget | null = resolveTarget(operation, model);

  if (!target && USE_STAGEHAND_DISCOVERY) {
    console.log("🧠 TargetResolver found nothing. Trying Stagehand.observe discovery...");
    target = await stagehandDiscoverTarget(runtime, operation);
  }

  if (!target && operation.type !== "set-time") {
    throw new Error(`No target resolved for operation ${operation.type}, label=${operation.targetLabel}, value=${operation.value}`);
  }

  const result = await executeOperation(page, operation, target, model);

  /*
    Important for dropdown portals/dialogs:
    after open/select/click, rebuild UI model.
  */
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => {});
  await page.waitForTimeout(300);

  const modelAfter = await buildUIModel(page);
  const validation = await validateOperation(page, operation, target, modelAfter, beforeUrl);

  if (!validation.success) {
    throw new Error(`Validation failed: ${validation.reason}`);
  }

  return {
    result,
    validation,
    modelAfter
  };
}

async function main() {
  console.log("🚀 Running agent:v2");
  console.log("Scenario:", scenarioName);

  const runtime = await createRuntime();

  const context: {
    lastDropdownLabel?: string | null;
  } = {};

  let completed = 0;
  const errors: any[] = [];

  try {
    for (const step of steps) {
      console.log(`\n🚀 Schritt ${step.id}: ${step.instruction}`);

      const operation = interpretStep(step, context);

      console.log("🧭 Operation:", {
        type: operation.type,
        targetLabel: operation.targetLabel,
        targetKind: operation.targetKind,
        value: operation.value,
        confidence: operation.confidence,
        reason: operation.reason
      });

      let success = false;

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          const output = await runStep({
            runtime,
            operation,
            context
          });

          console.log("✅ Success:", {
            strategy: output.result.strategy,
            selector: output.result.selector,
            validation: output.validation.reason
          });

          if (operation.type === "open-dropdown") {
            context.lastDropdownLabel = operation.targetLabel;
          }

          completed++;
          success = true;
          break;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.log(`❌ Attempt ${attempt}: ${message}`);

          errors.push({
            stepId: step.id,
            instruction: step.instruction,
            attempt,
            error: message
          });

          /*
            Repair principle:
            rebuild UI model naturally happens on next attempt.
            For now no generic ActionResolver. Stagehand.observe is target discovery only.
          */
          await sleep(800);
        }
      }

      if (!success) {
        console.log(`🛑 Schritt ${step.id} endgültig fehlgeschlagen.`);
        break;
      }
    }

    const final = await validateFinalState(runtime.page, EXPECTED_TEXTS);

    console.log("\n📊 Run summary:", {
      completed,
      total: steps.length,
      success: completed === steps.length && final.success,
      final,
      errors
    });

    process.exit(completed === steps.length && final.success ? 0 : 1);
  } finally {
    await runtime.close();
  }
}

main().catch((err) => {
  console.error("🛑 Critical error:", err);
  process.exit(1);
});