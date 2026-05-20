import { Operation, ResolvedTarget, UIElement, UIModel } from "./types.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function includes(a: string | null | undefined, b: string | null | undefined) {
  const x = normalize(a);
  const y = normalize(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

function kindScore(opKind: string | null, element: UIElement) {
  if (!opKind) return 0;

  if (opKind === element.kind) return 40;

  if (opKind === "input" && ["input", "textarea", "contenteditable"].includes(element.kind)) return 30;
  if (opKind === "button" && ["button"].includes(element.kind)) return 35;
  if (opKind === "link" && ["link"].includes(element.kind)) return 35;
  if (opKind === "combobox" && ["select", "combobox"].includes(element.kind)) return 40;
  if (opKind === "option" && ["option"].includes(element.kind)) return 40;
  if (opKind === "password" && element.kind === "password") return 50;
  if (opKind === "row" && ["row", "cell"].includes(element.kind)) return 25;
  if (opKind === "switch" && ["switch", "checkbox"].includes(element.kind)) return 40;

  return -20;
}

function labelScore(label: string | null, element: UIElement) {
  if (!label) return 0;

  const wanted = normalize(label);
  const elementLabel = normalize(element.label);
  const aria = normalize(element.ariaLabel);
  const placeholder = normalize(element.placeholder);
  const text = normalize(element.text);
  const name = normalize(element.name);
  const id = normalize(element.id);

  let score = 0;

  /*
    Exact label is strongest.
  */
  if (elementLabel === wanted) score += 70;
  else if (aria === wanted) score += 60;
  else if (placeholder === wanted) score += 50;
  else if (text === wanted) score += 45;
  else if (name === wanted || id === wanted) score += 35;

  /*
    Password-specific guardrails.
  */
  const wantsRepeat =
    wanted.includes("wiederholen") ||
    wanted.includes("repeat");

  const elementIsRepeat =
    elementLabel.includes("wiederholen") ||
    elementLabel.includes("repeat") ||
    id.includes("repeat") ||
    name.includes("repeat");

  if (wanted.includes("passwort") || wanted.includes("password")) {
    if (wantsRepeat && !elementIsRepeat) score -= 80;
    if (!wantsRepeat && elementIsRepeat) score -= 80;
  }

  /*
    Soft contains only if it is not a dangerous password mismatch.
  */
  const dangerousPasswordMismatch =
    (wanted.includes("passwort") || wanted.includes("password")) &&
    wantsRepeat !== elementIsRepeat;

  if (!dangerousPasswordMismatch) {
    if (elementLabel && elementLabel.includes(wanted)) score += 20;
    if (wanted && wanted.includes(elementLabel)) score += 10;
  }

  return score;
}

function valueScore(value: string | null, element: UIElement) {
  if (!value) return 0;

  let score = 0;

  if (includes(element.text, value)) score += 40;
  if (includes(element.label, value)) score += 20;
  if (includes(element.value, value)) score += 20;
  if (element.options.some((o) => includes(o, value))) score += 45;
  if (includes(element.ancestorText, value)) score += 25;

  return score;
}

export function resolveTarget(operation: Operation, model: UIModel): ResolvedTarget | null {
  const scored = model.elements
    .filter((el) => el.visible && el.enabled)
    .map((el) => {
      let score = 0;

      score += kindScore(operation.targetKind, el);
      score += labelScore(operation.targetLabel, el);
      score += valueScore(operation.value, el);

      if (el.source.ax) score += 8;
      if (el.occluded) score -= 100;

      if (operation.type === "select-option") {
        if (el.kind === "option" && includes(el.text || el.label, operation.value)) score += 60;
        if (["select", "combobox"].includes(el.kind) && el.options.some((o) => includes(o, operation.value))) score += 45;
      }

      if (operation.type === "open-dropdown") {
        if (["select", "combobox"].includes(el.kind)) score += 50;
      }

      if (operation.type === "click-link" && el.kind === "link") score += 50;
      if (operation.type === "click-button" && el.kind === "button") score += 50;

      return {
        el,
        score
      };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0];

  if (!best || best.score < 35) return null;

  /*
    For click/link/button with a concrete label, do not accept a target
    whose label/text does not match at all.
    This prevents "REGISTRIEREN button" from clicking "Zurück zur Anmeldung".
  */
  if (
    ["click-link", "click-button"].includes(operation.type) &&
    operation.targetLabel
  ) {
    const wanted = normalize(operation.targetLabel);
    const actual = normalize(
      [
        best.el.label,
        best.el.text,
        best.el.ariaLabel,
        best.el.testId,
      ]
        .filter(Boolean)
        .join(" ")
    );

    if (!actual.includes(wanted) && !wanted.includes(actual)) {
      return null;
    }
  }

  return {
    element: best.el,
    confidence: Math.min(0.99, best.score / 120),
    reason: `Best target ${best.el.uid} with score ${best.score}`
  };
}