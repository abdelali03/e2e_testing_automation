import { Runtime } from "./runtime.js";
import { Operation, ResolvedTarget, UIElement } from "./types.js";

export async function stagehandDiscoverTarget(
  runtime: Runtime,
  operation: Operation
): Promise<ResolvedTarget | null> {
  if (!runtime.stagehand) return null;

  const query = [
    operation.type,
    operation.targetLabel ? `target label: ${operation.targetLabel}` : "",
    operation.value ? `value: ${operation.value}` : "",
    operation.instruction
  ]
    .filter(Boolean)
    .join(" | ");

  try {
    const actions = await runtime.stagehand.observe(query, {
      page: runtime.page
    });

    const first = Array.isArray(actions) ? actions[0] : null;

    const selector =
      first?.selector ||
      first?.xpath ||
      first?.arguments?.selector ||
      first?.methodArguments?.selector ||
      null;

    if (!selector) return null;

    const element: UIElement = {
      uid: `stagehand_${Date.now()}`,
      kind:
        operation.type === "click-link"
          ? "link"
          : operation.type === "open-dropdown"
            ? "combobox"
            : operation.type === "select-option"
              ? "option"
              : operation.targetKind || "unknown",
      tag: "unknown",
      role: null,
      label: operation.targetLabel,
      text: operation.value || operation.targetLabel,
      value: null,
      placeholder: null,
      name: null,
      id: null,
      testId: null,
      ariaLabel: null,
      enabled: true,
      visible: true,
      occluded: false,
      options: [],
      box: null,
      ancestorText: "",
      selectorCandidates: [
        {
          type: "css",
          value: selector,
          score: 100,
          reason: "stagehand observe selector"
        }
      ],
      source: {
        dom: false,
        ax: false,
        stagehand: true
      }
    };

    return {
      element,
      confidence: 0.75,
      reason: "Stagehand observe discovery"
    };
  } catch (err) {
    console.warn("⚠️ Stagehand discovery failed:", err instanceof Error ? err.message : String(err));
    return null;
  }
}