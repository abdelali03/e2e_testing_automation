import { PlannedScenario } from "./types.js";

export const scenario: PlannedScenario = {
  name: "Create appointment with LLM-classified Playwright hybrid agent",
  steps: [
  { id: 11, instruction: "Fill the username or email field with aelamine@conet.de" },
  { id: 12, instruction: "Fill the login password field with 12345678" },
  { id: 13, instruction: "Click the ANMELDEN login button" },
  { id: 14, instruction: "Click the table row containing 01.05.2026 to navigate to page of 01.05.2026 day zeiterfassung" },
  { id: 15, instruction: "click the zeile hinzufügen button to add new row" },
   { id: 16, instruction: "Set Start time to 09:00" },
  { id: 17, instruction: "Set Ende time to 10:00" },
  { id: 18, instruction: "Fill beschreibung field with terminbeschreibung" },
  { id: 20, instruction: "Click the Prüfen und speichern" },
],
};

export const browserUseFullTask = `
Login with username or email test@conet.de and password Passwort123.
Navigate to Termine.
Create an appointment:
Name des Termins: testtermin
Kurzbeschreibung: terminbeschreibung
Ende time: 12:00
Start time: 11:00
Date: 20.05.2026
Click Termin erstellen.
Verify that the appointment was created.
`;
