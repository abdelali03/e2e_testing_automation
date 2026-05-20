import "dotenv/config";

import {
  AGENT_MODE,
  APP_URL,
  DEBUG_UI_OBSERVER,
  LLM_MODEL,
  LLM_PROVIDER,
  MAX_ATTEMPTS,
  RUN_BROWSER_USE_ON_FAILURE,
  USE_STAGEHAND_DISCOVERY,
  validateEnv,
} from "./config.js";

import { planScenario } from "./agents/plannerAgent.js";
import { observeUi, printUiSnapshot } from "./agents/uiObserverAgent.js";
import { classifyStepWithLLM } from "./agents/classifierAgent.js";

import {
  executeCached,
  executePlaywrightStep,
} from "./agents/playwrightExecutorAgent.js";

import { executeWithStagehandDiscovery } from "./agents/stagehandDiscoveryAgent.js";
import { validateFinalState, validateStep } from "./agents/validatorAgent.js";
import { runBrowserUseFullTask } from "./agents/browserUseAgent.js";
import { createPlaywrightBrowser, safeClose } from "./browser/playwrightClient.js";

import {
  getCachedSelector,
  markCachedSelectorFailed,
  saveSuccessfulSelector,
} from "./cache/selectorCache.js";

import { createInitialReport, writeReport } from "./evaluation/logger.js";
import { synchronizeAfterAction } from "./agents/stateSyncAgent.js";

import { resolveActionPlan } from "./agents/actionResolverAgent.js";
import { executeActionPlan } from "./agents/primitiveExecutorAgent.js";
import { resolveRepairActionPlan } from "./agents/repairPlannerAgent.js";

import { ActionLog, ExecutionResult } from "./types.js";

validateEnv();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stabilizePage(page: any) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});
  await page.waitForTimeout(700);
}

function canUseStagehandForType(type: string) {
  return new Set([
    "click",
    "navigation",
    "dropdown",
    "dialog",
    "form-fill",
    "table",
    "unknown",
  ]).has(type);
}

function methodForCache(result: ExecutionResult, classifiedType: string) {
  if (result.strategy === "playwright-keyboard") return "keyboard";

  if (
    classifiedType === "click" ||
    classifiedType === "navigation" ||
    classifiedType === "table" ||
    classifiedType === "switch" ||
    classifiedType === "checkbox" ||
    classifiedType === "radio"
  ) {
    return "click";
  }

  if (classifiedType === "file-upload") return "file";

  return "fill";
}

function isCacheableSelector(selector?: string | null) {
  if (!selector) return false;

  return (
    !selector.startsWith("getBy") &&
    !selector.startsWith("click-cell(") &&
    !selector.startsWith("click-near-text(") &&
    !selector.startsWith("keyboard") &&
    !selector.startsWith("press(") &&
    !selector.startsWith("wait(") &&
    selector !== "action-plan"
  );
}
function shouldAllowActionResolver(classified: any) {
  /*
    ActionResolver NICHT für normale Formularfelder.
    Sonst füllt er wieder falsche Inputs.
  */
  if (classified.type === "form-fill") {
    const text = `${classified.step} ${classified.targetLabel}`.toLowerCase();

    const isEditableCell =
      text.includes("beschreibung") ||
      text.includes("description") ||
      text.includes("tabelle") ||
      text.includes("table") ||
      text.includes("cell") ||
      text.includes("zelle");

    return isEditableCell;
  }

  return ["table", "unknown", "dialog"].includes(classified.type);
}

async function runExecutionWithFallbacks(args: {
  page: any;
  stagehand: any;
  step: any;
  classified: any;
  snapshot: any;
  report: any;
}): Promise<ExecutionResult> {
  const { page, stagehand, classified, snapshot, report } = args;

  try {
    return await executePlaywrightStep(page, classified, snapshot);
  } catch (playwrightErr) {
    /*
      Nur schwierige Fälle dürfen zum ActionResolver.
      Normale Inputs NICHT.
    */
    if (shouldAllowActionResolver(classified)) {
      try {
        const plan = await resolveActionPlan(classified, snapshot);

        if (DEBUG_UI_OBSERVER) {
          console.log("🧩 Action Plan:", JSON.stringify(plan, null, 2));
        }

        if (!plan.actions.length) {
          throw new Error("Action plan contains no actions.");
        }

        return await executeActionPlan(page, plan, classified, snapshot);
      } catch {
        // weiter zu Stagehand
      }
    }

    if (
      USE_STAGEHAND_DISCOVERY &&
      stagehand &&
      canUseStagehandForType(classified.type)
    ) {
      console.log("⚠️ Playwright failed. Trying Stagehand discovery.");

      const result = await executeWithStagehandDiscovery(
        stagehand,
        page,
        classified
      );

      report.stagehandDiscoveries++;

      return result;
    }

    throw playwrightErr;
  }
}

async function repairAfterValidationFailure(args: {
  page: any;
  stagehand: any;
  classified: any;
  originalSnapshot: any;
  currentSnapshot: any;
  currentValidation: any;
  report: any;
}): Promise<{
  result: ExecutionResult | null;
  validation: any;
}> {
  const {
    page,
    stagehand,
    classified,
    originalSnapshot,
    currentSnapshot,
    currentValidation,
    report,
  } = args;

  console.log(
    "⚠️ Validation failed after executor. Trying Action Resolver repair..."
  );

  let lastRepairError = JSON.stringify(currentValidation);
  let stepValidation = currentValidation;
  let result: ExecutionResult | null = null;
  let failedPlan: any = null;

  /*
    Repair attempt 1:
    normal Action Resolver plan based on current UI.

    Repair attempt 2:
    diagnostic Repair Planner based on failed plan/error.
  */
  for (let repairAttempt = 1; repairAttempt <= 2; repairAttempt++) {
    const beforeRepairSnapshot = await observeUi(page);

    try {
      const repairPlan =
        repairAttempt === 1
          ? await resolveActionPlan(classified, beforeRepairSnapshot)
          : await resolveRepairActionPlan({
              classified,
              failedPlan,
              beforeSnapshot: originalSnapshot,
              afterSnapshot: beforeRepairSnapshot,
              error: lastRepairError,
              attempt: repairAttempt,
            });

      failedPlan = repairPlan;

      if (DEBUG_UI_OBSERVER) {
        console.log(
          repairAttempt === 1
            ? "🧩 Repair Action Plan:"
            : "🛠️ AI Diagnosis Repair Plan:",
          JSON.stringify(repairPlan, null, 2)
        );
      }

      result = await executeActionPlan(
        page,
        repairPlan,
        classified,
        beforeRepairSnapshot
      );

      const repairSync = await synchronizeAfterAction(
        page,
        classified,
        beforeRepairSnapshot
      );

      if (DEBUG_UI_OBSERVER) {
        console.log("🔄 Repair State Sync:", {
          changed: repairSync.changed,
          urlChanged: repairSync.urlChanged,
          textChanged: repairSync.textChanged,
          beforeUrl: repairSync.beforeUrl,
          afterUrl: repairSync.afterUrl,
          reason: repairSync.reason,
        });
      }

      stepValidation = await validateStep(page, classified);

      if (stepValidation.success !== false) {
        return {
          result,
          validation: stepValidation,
        };
      }

      lastRepairError = JSON.stringify(stepValidation);
    } catch (repairErr) {
      lastRepairError =
        repairErr instanceof Error ? repairErr.message : String(repairErr);
    }
  }

  /*
    Final repair:
    Stagehand Discovery after failed repair plans.
  */
  if (
    USE_STAGEHAND_DISCOVERY &&
    stagehand &&
    canUseStagehandForType(classified.type)
  ) {
    const beforeStagehandSnapshot = await observeUi(page);

    console.log(
      "⚠️ Repair plans failed. Trying Stagehand discovery on same page..."
    );

    result = await executeWithStagehandDiscovery(
      stagehand,
      page,
      classified
    );

    report.stagehandDiscoveries++;

    const stagehandSync = await synchronizeAfterAction(
      page,
      classified,
      beforeStagehandSnapshot
    );

    if (DEBUG_UI_OBSERVER) {
      console.log("🔄 Stagehand Repair State Sync:", {
        changed: stagehandSync.changed,
        urlChanged: stagehandSync.urlChanged,
        textChanged: stagehandSync.textChanged,
        beforeUrl: stagehandSync.beforeUrl,
        afterUrl: stagehandSync.afterUrl,
        reason: stagehandSync.reason,
      });
    }

    stepValidation = await validateStep(page, classified);

    return {
      result,
      validation: stepValidation,
    };
  }

  throw new Error(
    `Step validation failed after all repairs: ${JSON.stringify(
      stepValidation
    )}; lastRepairError=${lastRepairError}`
  );
}

async function main() {
  const plannedScenario = await planScenario();

  const report = createInitialReport({
    scenarioName: plannedScenario.name,
    mode: AGENT_MODE,
    provider: LLM_PROVIDER,
    model: LLM_MODEL,
    appUrl: APP_URL,
    totalSteps: plannedScenario.steps.length,
  });

  const runStart = Date.now();

  console.log("Mode:", AGENT_MODE);
  console.log("LLM Provider:", LLM_PROVIDER);
  console.log("LLM Model:", LLM_MODEL);

  if (AGENT_MODE === "browser-use-only") {
    report.browserUseResult = await runBrowserUseFullTask();
    report.success = report.browserUseResult.success === true;
    report.durationMs = Date.now() - runStart;
    await writeReport(report);
    process.exit(report.success ? 0 : 1);
  }

  let sharedSession: any = null;

  try {
    sharedSession = await createPlaywrightBrowser();

    const page = sharedSession.page;
    const stagehand = sharedSession.stagehand;

    for (const step of plannedScenario.steps) {
      console.log(`\n🚀 Schritt ${step.id}: ${step.instruction}`);

      let stepDone = false;

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const stepStart = Date.now();
        const currentUrl = page.url();

        try {
          const snapshot = await observeUi(page);

          if (DEBUG_UI_OBSERVER) {
            printUiSnapshot(snapshot);
          }

          const classified = await classifyStepWithLLM(step, snapshot);
          report.llmClassifications++;

          console.log("🧠 Classified:", {
            type: classified.type,
            targetLabel: classified.targetLabel,
            targetValue: classified.targetValue,
            strategy: classified.preferredStrategy,
            confidence: classified.confidence,
          });

          let result: ExecutionResult | null = null;

          /*
            1. Cache first.
          */
          const cached = await getCachedSelector(currentUrl, step);

          if (cached && classified.preferredStrategy !== "stagehand-discovery") {
            try {
              await executeCached(
                page,
                cached.selector,
                cached.method,
                cached.value
              );

              result = {
                success: true,
                strategy: "cache",
                selector: cached.selector,
                value: cached.value,
              };

              report.cacheHitCount++;
            } catch {
              await markCachedSelectorFailed(currentUrl, step);
              report.cacheHitCount++;

              console.log("⚠️ Cache failed, trying normal execution...");
            }
          } else {
            report.cacheMissCount++;
          }

          /*
            2. If no cache result:
               Playwright → ActionPlan → Stagehand.
          */
          if (!result) {
            result = await runExecutionWithFallbacks({
              page,
              stagehand,
              step,
              classified,
              snapshot,
              report,
            });
          }

          if (!result || !result.success) {
            throw new Error(result?.error || "Execution failed");
          }

          /*
            3. State sync.
          */
          const syncResult = await synchronizeAfterAction(
            page,
            classified,
            snapshot
          );

          if (DEBUG_UI_OBSERVER) {
            console.log("🔄 State Sync:", {
              changed: syncResult.changed,
              urlChanged: syncResult.urlChanged,
              textChanged: syncResult.textChanged,
              beforeUrl: syncResult.beforeUrl,
              afterUrl: syncResult.afterUrl,
              reason: syncResult.reason,
            });
          }

          /*
            4. Validation.
          */
          let stepValidation = await validateStep(page, classified);

          /*
            5. If validation fails:
               ActionPlan Repair → AI Diagnosis Repair → Stagehand.
          */
          if (stepValidation.success === false) {
            const repairResult = await repairAfterValidationFailure({
              page,
              stagehand,
              classified,
              originalSnapshot: snapshot,
              currentSnapshot: await observeUi(page),
              currentValidation: stepValidation,
              report,
            });

            result = repairResult.result || result;
            stepValidation = repairResult.validation;

            if (stepValidation.success === false) {
              throw new Error(
                `Step validation failed after repairs: ${JSON.stringify(
                  stepValidation
                )}`
              );
            }
          }

          /*
            6. Save cache only for real executable selectors.
          */
          if (
            result.strategy !== "cache" &&
            isCacheableSelector(result.selector)
          ) {
            await saveSuccessfulSelector(
              currentUrl,
              step,
              result.selector!,
              methodForCache(result, classified.type),
              result.value
            );
          }

          /*
            7. Log success.
          */
          report.completedSteps++;

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            type: classified.type,
            attempt,
            strategy: result.strategy,
            success: true,
            selector: result.selector,
            value: result.value,
            durationMs: Date.now() - stepStart,
          } satisfies ActionLog);

          console.log(`✅ Schritt ${step.id} mit ${result.strategy}`);

          stepDone = true;
          break;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);

          report.retryCount++;

          report.errors.push({
            stepId: step.id,
            step: step.instruction,
            attempt,
            error: message,
          });

          console.log(`❌ Schritt ${step.id} Attempt ${attempt}: ${message}`);

          await sleep(message.includes("429") ? 2500 : 800);
        }
      }

      if (!stepDone) {
        report.failedSteps++;
        console.log(`🛑 Schritt ${step.id} endgültig fehlgeschlagen.`);
        break;
      }

      await stabilizePage(page);
    }

    /*
      Final validation.
    */
    if (report.failedSteps === 0 && report.completedSteps === report.totalSteps) {
      report.validation = await validateFinalState(page);
      report.success = report.validation.success === true;
    } else {
      report.validation = {
        success: false,
        reason: "Skipped final validation because at least one step failed.",
      };

      report.success = false;
    }

    /*
      Optional browser-use fallback.
    */
    if (!report.success && RUN_BROWSER_USE_ON_FAILURE) {
      console.log("\n⚠️ Main agent failed. Running browser-use fallback...");
      report.browserUseResult = await runBrowserUseFullTask();
      report.success = report.browserUseResult.success === true;
    }

    report.durationMs = Date.now() - runStart;

    await writeReport(report);

    process.exit(report.success ? 0 : 1);
  } finally {
    await safeClose(sharedSession);
  }
}

main().catch(async (err) => {
  console.error("🛑 Kritischer Fehler:", err);
  process.exit(1);
});