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
import { discoverWithStagehand } from "./agents/stagehandDiscoveryAgent.js";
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

  let browser = null;

  try {
    const created = await createPlaywrightBrowser();
    browser = created.browser;
    const page = created.page;

    for (const step of plannedScenario.steps) {
      console.log(`\n🚀 Schritt ${step.id}: ${step.instruction}`);

      let stepDone = false;

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const stepStart = Date.now();
        const currentUrl = page.url();

        try {
          /**
           * 1. Observe current UI state
           */
          const snapshot = await observeUi(page);

          if (DEBUG_UI_OBSERVER) {
            printUiSnapshot(snapshot);
          }

          /**
           * 2. LLM classifies the step
           */
          const classified = await classifyStepWithLLM(step, snapshot);
          report.llmClassifications++;

          console.log("🧠 Classified:", {
            type: classified.type,
            targetLabel: classified.targetLabel,
            targetValue: classified.targetValue,
            strategy: classified.preferredStrategy,
            confidence: classified.confidence,
          });

          /**
           * 3. Execute action using:
           *    A) selector cache
           *    B) Playwright executor
           *    C) optional Stagehand discovery fallback
           */
          let result: ExecutionResult | null = null;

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
            } catch (err) {
              await markCachedSelectorFailed(currentUrl, step);
              report.cacheHitCount++;

              console.log("⚠️ Cache failed, trying Playwright executor...");
            }
          } else {
            report.cacheMissCount++;
          }

          if (!result) {
            try {
              result = await executePlaywrightStep(page, classified, snapshot);
            } catch (err) {
              if (!USE_STAGEHAND_DISCOVERY) {
                throw err;
              }

              console.log("⚠️ Playwright failed, trying Stagehand discovery...");

              const discovered = await discoverWithStagehand(
                classified,
                currentUrl
              );

              report.stagehandDiscoveries++;

              if (!discovered?.selector) {
                throw err;
              }

              const locator = page.locator(discovered.selector).first();

              if (classified.targetValue && classified.type === "form-fill") {
                await locator.fill(classified.targetValue);

                result = {
                  success: true,
                  strategy: "stagehand-discovery",
                  selector: discovered.selector,
                  value: classified.targetValue,
                };
              } else {
                await locator.click();

                result = {
                  success: true,
                  strategy: "stagehand-discovery",
                  selector: discovered.selector,
                  value: classified.targetValue,
                };
              }
            }
          }

          if (!result || !result.success) {
            throw new Error(result?.error || "Execution failed");
          }

          /**
           * 4. Generic state synchronization after EVERY action
           *    This is important for React/SPA routing, async rendering, dialogs, submits, etc.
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

          /**
           * 5. Validate step AFTER state sync
           */
          const stepValidation = await validateStep(page, classified);

          if (stepValidation.success === false) {
            throw new Error(
              `Step validation failed: ${JSON.stringify(stepValidation)}`
            );
          }

          /**
           * 6. Save selector only after successful execution + validation.
           *    Do not re-save cache hits.
           */
          if (result.strategy !== "cache") {
            await saveSuccessfulSelector(
              currentUrl,
              step,
              result.selector || "",
              result.strategy === "playwright-keyboard"
                ? "keyboard"
                : classified.type === "click" ||
                    classified.type === "navigation"
                  ? "click"
                  : "fill",
              result.value
            );
          }

          /**
           * 7. Log success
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

    /**
     * Final validation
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

    /**
     * Optional browser-use fallback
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
    await safeClose(browser);
  }
}

main().catch(async (err) => {
  console.error("🛑 Kritischer Fehler:", err);
  process.exit(1);
});