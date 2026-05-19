import fs from "fs/promises";
import { AgentReport } from "../types.js";

export function createInitialReport(input: {
  scenarioName: string;
  mode: any;
  provider: string;
  stagehandModel: string;
  browserUseModel: string;
  appUrl: string;
  totalSteps: number;
}): AgentReport {
  return {
    scenarioName: input.scenarioName,
    mode: input.mode,
    provider: input.provider,
    stagehandModel: input.stagehandModel,
    browserUseModel: input.browserUseModel,
    appUrl: input.appUrl,

    success: false,
    totalSteps: input.totalSteps,
    completedSteps: 0,
    failedSteps: 0,
    retryCount: 0,
    cacheHitCount: 0,
    cacheMissCount: 0,
    durationMs: 0,

    validation: null,
    browserUseResult: null,

    actions: [],
    errors: [],
  };
}

export async function writeReport(report: AgentReport) {
  await fs.mkdir("evaluation-results", { recursive: true });

  await fs.writeFile(
    "evaluation-results/playwright-hybrid-result.json",
    JSON.stringify(report, null, 2),
    "utf-8"
  );
}