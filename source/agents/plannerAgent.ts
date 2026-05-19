import { PlannedScenario } from "../types.js";
import { scenario } from "../scenario.js";

export async function planScenario(): Promise<PlannedScenario> {
  return scenario;
}