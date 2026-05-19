import axios from "axios";
import { APP_URL, HEADLESS, PYTHON_AGENT_URL } from "../config.js";
import { browserUseFullTask } from "../scenario.js";

export async function runBrowserUseFullTask() {
  try {
    const res = await axios.post(
      PYTHON_AGENT_URL,
      {
        url: APP_URL,
        task: browserUseFullTask,
        headless: HEADLESS,
        max_steps: Number(process.env.BROWSER_USE_MAX_STEPS || 15),
      },
      {
        timeout: Number(process.env.BROWSER_USE_TIMEOUT_MS || 180000),
      }
    );

    return {
      success: res.data?.success === true,
      finalState: res.data?.final_state,
      error: res.data?.error,
    };
  } catch (err: any) {
    return {
      success: false,
      finalState: "browser-use request failed",
      error: err?.message || String(err),
    };
  }
}