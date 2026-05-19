import { PlannedScenario } from "./types.js";

export const scenario: PlannedScenario = {
  name: "Create appointment with robust Playwright hybrid agent",
  steps: [
    { id: 11, instruction: "Fill the username or email field with test@conet.de" },
    { id: 12, instruction: "Fill the login password field with Passwort123" },
    { id: 13, instruction: "Click the ANMELDEN login button" },
    { id: 14, instruction: "Click the Termine navigation button" },

    { id: 15, instruction: "Fill the Name des Termins field with testtermin" },
    { id: 16, instruction: "Fill the Kurzbeschreibung field with terminbeschreibung" },

    // Wichtig: Ende zuerst setzen, dann Start.
    { id: 17, instruction: "Set Ende time to 12:00" },
    { id: 18, instruction: "Set Start time to 11:00" },

    { id: 19, instruction: "Set date field to 20.05.2026" },
    { id: 20, instruction: "Click the Termin erstellen button" },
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
Verify that the appointment was created successfully.
`;