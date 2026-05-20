import { Operation, TestStep } from "./types.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function hasWord(text: string, word: string) {
  return new RegExp(`\\b${word}\\b`, "i").test(text);
}

function email(text: string) {
  return text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || null;
}

function quoted(text: string) {
  return text.match(/["']([^"']+)["']/)?.[1]?.trim() || null;
}

function afterWith(text: string) {
  return (
    text.match(/\bwith\s+(.+)$/i)?.[1]?.trim() ||
    text.match(/\bmit\s+(.+)$/i)?.[1]?.trim() ||
    null
  );
}

function time(text: string) {
  return text.match(/\b\d{1,2}:\d{2}\b/)?.[0] || null;
}

function date(text: string) {
  return (
    text.match(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/)?.[0] ||
    text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ||
    null
  );
}

function value(text: string) {
  return email(text) || quoted(text) || afterWith(text);
}

function labelFromStep(text: string) {
  const n = normalize(text);

  if (n.includes("email address") || n.includes("e-mail") || n.includes("email")) return "E-Mail-Adresse";
  if (n.includes("username") || n.includes("benutzername")) return "Benutzername / E-Mail";
  if (n.includes("repeat password") || n.includes("passwort wiederholen")) return "Passwort wiederholen";
  if (n.includes("password") || n.includes("passwort")) return "Passwort";
  if (n.includes("vorname") || n.includes("first name")) return "Vorname";
  if (n.includes("nachname") || n.includes("last name")) return "Nachname";
  if (n.includes("erfahrungsstufe")) return "Erfahrungsstufe";
  if (n.includes("name des termins")) return "Name des Termins";
  if (n.includes("kurzbeschreibung")) return "Kurzbeschreibung";
  if (n.includes("beschreibung") || n.includes("description")) return "Beschreibung";
  if (n.includes("datum") || n.includes("date")) return "Datum";
  if (n.includes("start")) return "Start";
  if (n.includes("ende") || n.includes("end")) return "Ende";

  return null;
}

function clickText(text: string) {
  const n = normalize(text);

  /*
    Important:
    "Registrieren link" and "REGISTRIEREN button" are different targets.
  */
  if (
    n.includes("registrieren") &&
    (n.includes("button") ||
      n.includes("submit") ||
      n.includes("final") ||
      n.includes("abschicken"))
  ) {
    return "REGISTRIEREN";
  }

  if (n.includes("registrieren") && n.includes("link")) {
    return "Registrieren";
  }

  if (n.includes("anmelden")) return "ANMELDEN";
  if (n.includes("passwort vergessen")) return "Passwort vergessen?";
  if (n.includes("zurück zur anmeldung") || n.includes("zurueck zur anmeldung")) {
    return "Zurück zur Anmeldung";
  }

  if (n.includes("termine")) return "Termine";
  if (n.includes("start")) return "Start";
  if (n.includes("template")) return "Template";
  if (n.includes("prüfen") || n.includes("pruefen")) return "PRÜFEN UND SPEICHERN";
  if (n.includes("termin erstellen")) return "TERMINE ERSTELLEN";
  if (n.includes("speichern")) return "Speichern";
  if (n.includes("junior")) return "Junior";

  return quoted(text) || text
    .replace(/\bclick\b/gi, "")
    .replace(/\bthe\b/gi, "")
    .replace(/\bbutton\b/gi, "")
    .replace(/\blink\b/gi, "")
    .replace(/\boption\b/gi, "")
    .replace(/\bor\b/gi, "")
    .trim();
}

export function interpretStep(step: TestStep, context: { lastDropdownLabel?: string | null }): Operation {
  const raw = step.instruction;
  const n = normalize(raw);

  const v = value(raw);
  const t = time(raw);
  const d = date(raw);

  if ((hasWord(n, "fill") || hasWord(n, "type") || hasWord(n, "enter") || n.includes("eingeben")) && t) {
    return {
      stepId: step.id,
      instruction: raw,
      type: "set-time",
      targetLabel: labelFromStep(raw),
      targetKind: "spinbutton",
      value: t,
      confidence: 0.98,
      reason: "deterministic time operation"
    };
  }

  if ((hasWord(n, "fill") || hasWord(n, "type") || n.includes("eingeben")) && d) {
    return {
      stepId: step.id,
      instruction: raw,
      type: "set-date",
      targetLabel: labelFromStep(raw) || "Datum",
      targetKind: "input",
      value: d,
      confidence: 0.95,
      reason: "deterministic date operation"
    };
  }

  if (hasWord(n, "fill") || hasWord(n, "type") || hasWord(n, "enter") || email(raw)) {
    const label = labelFromStep(raw);
    const isPassword = normalize(label).includes("passwort") || n.includes("password");

    return {
      stepId: step.id,
      instruction: raw,
      type: isPassword ? "fill-password" : "fill-text",
      targetLabel: label,
      targetKind: isPassword ? "password" : "input",
      value: v,
      confidence: 0.98,
      reason: "deterministic field fill"
    };
  }

  if (n.includes("open") && (n.includes("dropdown") || n.includes("select") || n.includes("erfahrungsstufe"))) {
    const label = labelFromStep(raw) || "Erfahrungsstufe";

    return {
      stepId: step.id,
      instruction: raw,
      type: "open-dropdown",
      targetLabel: label,
      targetKind: "combobox",
      value: null,
      confidence: 0.95,
      reason: "deterministic dropdown open"
    };
  }

  if (n.includes("option") || n.includes("junior")) {
    return {
      stepId: step.id,
      instruction: raw,
      type: "select-option",
      targetLabel: context.lastDropdownLabel || labelFromStep(raw),
      targetKind: "option",
      value: clickText(raw),
      confidence: 0.9,
      reason: "deterministic option select"
    };
  }

  if (n.includes("table row") || n.includes("row containing") || n.includes("zeile")) {
    return {
      stepId: step.id,
      instruction: raw,
      type: "click-table-row",
      targetLabel: null,
      targetKind: "row",
      value: d || v || quoted(raw),
      confidence: 0.9,
      reason: "deterministic table row click"
    };
  }

  if (n.includes("switch") || n.includes("toggle") || n.includes("öffentlich") || n.includes("oeffentlich")) {
    return {
      stepId: step.id,
      instruction: raw,
      type: "set-switch",
      targetLabel: labelFromStep(raw) || "Öffentlicher Termin",
      targetKind: "switch",
      value: n.includes("false") || n.includes("privat") ? "false" : "true",
      confidence: 0.9,
      reason: "deterministic switch"
    };
  }

  if (hasWord(n, "click") || hasWord(n, "press") || n.includes("klick")) {
  const target = clickText(raw);

  const explicitButton =
    n.includes("button") ||
    n.includes("submit") ||
    n.includes("final") ||
    n.includes("abschicken") ||
    target === "REGISTRIEREN" ||
    target === "ANMELDEN" ||
    target === "TERMINE ERSTELLEN" ||
    target === "PRÜFEN UND SPEICHERN";

  const explicitLink =
    n.includes("link") ||
    target === "Registrieren" ||
    target === "Passwort vergessen?" ||
    target === "Zurück zur Anmeldung";

  const type = explicitButton
    ? "click-button"
    : explicitLink
      ? "click-link"
      : "click-button";

  return {
    stepId: step.id,
    instruction: raw,
    type,
    targetLabel: target,
    targetKind: type === "click-link" ? "link" : "button",
    value: null,
    confidence: 0.95,
    reason: "deterministic click with button/link disambiguation"
  };
}
}