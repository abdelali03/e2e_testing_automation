import { StepType, TestStep } from "../types.js";

function normalize(text: string) {
  return text.toLowerCase().trim();
}

export function classifyStep(step: TestStep): StepType {
  const text = normalize(step.instruction);

  if (text.includes("login") || text.includes("anmelden")) {
    if (text.includes("click")) return "click";
    return "login";
  }

  if (text.includes("navigate")) return "navigation";

  if (
    text.includes("time") ||
    text.includes("zeit") ||
    text.includes("start") ||
    text.includes("ende") ||
    /\d{1,2}[:.]\d{2}/.test(text)
  ) {
    return "time";
  }

  if (text.includes("date") || text.includes("datum")) {
    return "date";
  }

  if (
    text.includes("fill") ||
    text.includes("type") ||
    text.includes("username") ||
    text.includes("password") ||
    text.includes("passwort") ||
    text.includes("kurzbeschreibung") ||
    text.includes("name des termins")
  ) {
    return "form-fill";
  }

  if (
    text.includes("dropdown") ||
    text.includes("select") ||
    text.includes("option")
  ) {
    return "dropdown";
  }

  if (
    text.includes("click") ||
    text.includes("button") ||
    text.includes("link")
  ) {
    return "click";
  }

  if (
    text.includes("verify") ||
    text.includes("prüfe") ||
    text.includes("validate")
  ) {
    return "validation";
  }

  return "unknown";
}