import "dotenv/config";

import {
  AGENT_MODE,
  APP_URL,
  BROWSER_USE_MODEL,
  DEBUG_UI_OBSERVER,
  LLM_PROVIDER,
  MAX_ATTEMPTS,
  RUN_BROWSER_USE_ON_FAILURE,
  STAGEHAND_MODEL,
  validateEnv,
} from "./config.js";

import { planScenario } from "./agents/plannerAgent.js";
import { classifyStep } from "./agents/classifierAgent.js";
import { observeUi, printUiSnapshot } from "./agents/uiObserverAgent.js";
import { executePlaywrightStep, executeCached } from "./agents/playwrightExecutorAgent.js";
import { validateFinalState } from "./agents/validatorAgent.js";
import { runBrowserUseFullTask } from "./agents/browserUseAgent.js";
import { createPlaywrightBrowser, safeClose } from "./browser/playwrightClient.js";
import {
  getCachedSelector,
  markCachedSelectorFailed,
  saveSuccessfulSelector,
} from "./cache/selectorCache.js";
import { createInitialReport, writeReport } from "./evaluation/logger.js";
import { ActionLog } from "./types.js";

validateEnv();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const plannedScenario = await planScenario();

  const report = createInitialReport({
    scenarioName: plannedScenario.name,
    mode: AGENT_MODE,
    provider: LLM_PROVIDER,
    stagehandModel: STAGEHAND_MODEL,
    browserUseModel: BROWSER_USE_MODEL,
    appUrl: APP_URL,
    totalSteps: plannedScenario.steps.length,
  });

  console.log("Mode:", AGENT_MODE);
  console.log("LLM Provider:", LLM_PROVIDER);
  console.log("Stagehand Model:", STAGEHAND_MODEL);
  console.log("Browser-use Model:", BROWSER_USE_MODEL);

  const start = Date.now();

  if (AGENT_MODE === "browser-use-only") {
    report.browserUseResult = await runBrowserUseFullTask();
    report.success = report.browserUseResult.success === true;
    report.durationMs = Date.now() - start;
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

      const stepType = classifyStep(step);
      let stepDone = false;

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const started = Date.now();
        const currentUrl = page.url();

        try {
          const snapshot = await observeUi(page);

          if (DEBUG_UI_OBSERVER) {
            printUiSnapshot(snapshot);
          }

          const cached = await getCachedSelector(currentUrl, step);

          if (cached) {
            try {
              await executeCached(page, cached.selector, cached.method, cached.value);

              report.cacheHitCount++;
              report.completedSteps++;

              report.actions.push({
                stepId: step.id,
                step: step.instruction,
                stepType,
                attempt,
                strategy: "selector-cache",
                success: true,
                selector: cached.selector,
                value: cached.value,
                durationMs: Date.now() - started,
              } satisfies ActionLog);

              console.log(`✅ Schritt ${step.id} mit selector-cache`);
              stepDone = true;
              break;
            } catch (err) {
              await markCachedSelectorFailed(currentUrl, step);
              report.cacheHitCount++;
              throw err;
            }
          } else {
            report.cacheMissCount++;
          }

          const result = await executePlaywrightStep(page, step, stepType, snapshot);

          if (!result) {
            throw new Error(`No Playwright strategy for step type ${stepType}`);
          }

          await saveSuccessfulSelector(
            currentUrl,
            step,
            result.selector,
            result.method,
            result.value
          );

          report.completedSteps++;

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            stepType,
            attempt,
            strategy:
              result.method === "keyboard"
                ? "playwright-keyboard"
                : result.selector.includes("data-testid")
                  ? "playwright-testid"
                  : "playwright",
            success: true,
            selector: result.selector,
            value: result.value,
            durationMs: Date.now() - started,
          } satisfies ActionLog);

          console.log(`✅ Schritt ${step.id} mit Playwright`);
          stepDone = true;
          break;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);

          report.retryCount++;

          report.errors.push({
            stepId: step.id,
            step: step.instruction,
            stepType,
            attempt,
            error: message,
          });

          report.actions.push({
            stepId: step.id,
            step: step.instruction,
            stepType,
            attempt,
            strategy: "playwright",
            success: false,
            error: message,
            durationMs: Date.now() - started,
          } satisfies ActionLog);

          console.log(`❌ Schritt ${step.id} Attempt ${attempt}: ${message}`);

          await sleep(800);
        }
      }

      if (!stepDone) {
        report.failedSteps++;
        console.log(`🛑 Schritt ${step.id} endgültig fehlgeschlagen.`);
        break;
      }

      await page.waitForTimeout(400);
    }

    if (report.failedSteps === 0 && report.completedSteps === report.totalSteps) {
      report.validation = await validateFinalState(page);
      report.success = report.validation.success === true;
    } else {
      report.validation = {
        success: false,
        reason: "Skipped final validation because one or more steps failed.",
      };
      report.success = false;
    }

    if (!report.success && RUN_BROWSER_USE_ON_FAILURE) {
      console.log("\n⚠️ Playwright hybrid failed. Running browser-use fallback...");
      report.browserUseResult = await runBrowserUseFullTask();
      report.success = report.browserUseResult.success === true;
    }

    report.durationMs = Date.now() - start;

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