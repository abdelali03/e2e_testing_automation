import "dotenv/config";

import { createRuntime } from "./runtime.js";
import { buildUIModel, printUIModel } from "./uiModel.js";
import { validateEnv } from "./config.js";

validateEnv();

async function main() {
  const runtime = await createRuntime();

  try {
    const model = await buildUIModel(runtime.page);
    printUIModel(model);

    console.log("\nJSON:");
    console.log(JSON.stringify(model, null, 2));
  } finally {
    await runtime.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});