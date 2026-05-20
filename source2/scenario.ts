import { TestStep } from "./types.js";

export const scenarioName = "Registration and first flow";

export const steps: TestStep[] = [
  { id: 1, instruction: "Click the Registrieren link" },
  { id: 2, instruction: "Fill the email address field with test@conet.de" },
  { id: 3, instruction: "Fill the Vorname field with test" },
  { id: 4, instruction: "Fill the Nachname field with test" },
  { id: 5, instruction: "Open the Erfahrungsstufe dropdown" },
  { id: 6, instruction: "Click the Junior option" },
  { id: 7, instruction: "Fill the password field with Passwort123" },
  { id: 8, instruction: "Fill the repeat password field with Passwort123" },
  { id: 9, instruction: "Click the REGISTRIEREN button" }
];