export type AgentMode =
  | "playwright-hybrid"
  | "playwright-only"
  | "browser-use-only"
  | "compare";

export type StepType =
  | "navigation"
  | "login"
  | "form-fill"
  | "click"
  | "dropdown"
  | "time"
  | "date"
  | "checkbox"
  | "radio"
  | "switch"
  | "file-upload"
  | "table"
  | "dialog"
  | "validation"
  | "unknown";

export type ExecutionStrategy =
  | "cache"
  | "playwright-testid"
  | "playwright-label"
  | "playwright-role"
  | "playwright-css"
  | "playwright-keyboard"
  | "playwright-table"
  | "playwright-file"
  | "stagehand-discovery"
  | "browser-use"
  | "failed";

export type TestStep = {
  id: number;
  instruction: string;
};

export type PlannedScenario = {
  name: string;
  steps: TestStep[];
};

export type UiElement = {
  index: number;
  kind: string;
  selector: string;
  role?: string | null;
  text?: string | null;
  value?: string | null;
  label?: string | null;
  placeholder?: string | null;
  name?: string | null;
  type?: string | null;
  testId?: string | null;
  title?: string | null;
  disabled?: boolean;
  hasSvg?: boolean;
};

export type UiSnapshot = {
  url: string;
  title: string;
  visibleTextPreview: string;

  inputs: UiElement[];
  buttons: UiElement[];
  links: UiElement[];
  selects: UiElement[];
  checkboxes: UiElement[];
  radios: UiElement[];
  switches: UiElement[];
  spinbuttons: UiElement[];
  dialogs: UiElement[];
  tables: UiElement[];

  timeFields: Array<{
    label: "start" | "ende" | "unknown";
    hourIndex: number;
    minuteIndex: number;
    hourValue: string | null;
    minuteValue: string | null;
  }>;
};

export type ClassifiedStep = {
  stepId: number;
  step: string;
  type: StepType;

  targetLabel: string;
  targetValue: string | null;

  preferredStrategy:
    | "cache-first"
    | "testid-first"
    | "label-first"
    | "role-first"
    | "keyboard-first"
    | "stagehand-discovery"
    | "browser-use";

  requiresValidation: boolean;
  validationHint: string | null;

  confidence: number;
  reasoningShort: string;
};

export type ExecutionResult = {
  success: boolean;
  strategy: ExecutionStrategy;
  selector?: string;
  value?: string | null;
  error?: string;
};

export type CachedSelector = {
  key: string;
  urlPattern: string;
  stepText: string;
  selector: string;
  method: string;
  value?: string | null;
  successCount: number;
  failureCount: number;
  createdAt: string;
  lastUsedAt: string;
};

export type ActionLog = {
  stepId: number;
  step: string;
  type: StepType;
  attempt: number;
  strategy: ExecutionStrategy;
  success: boolean;
  selector?: string;
  value?: string | null;
  error?: string;
  durationMs: number;
};

export type AgentReport = {
  scenarioName: string;
  mode: AgentMode;
  provider: string;
  model: string;
  appUrl: string;

  success: boolean;
  totalSteps: number;
  completedSteps: number;
  failedSteps: number;
  retryCount: number;
  cacheHitCount: number;
  cacheMissCount: number;
  llmClassifications: number;
  stagehandDiscoveries: number;
  durationMs: number;

  validation: null | Record<string, unknown>;
  browserUseResult: null | Record<string, unknown>;

  actions: ActionLog[];
  errors: Array<Record<string, unknown>>;
};

export type PrimitiveAction =
  | {
      type: "click-selector";
      selector: string;
      description?: string;
    }
  | {
      type: "click-text";
      text: string;
      exact?: boolean;
      description?: string;
    }
  | {
      type: "click-near-text";
      text: string;
      offsetX?: number;
      offsetY?: number;
      description?: string;
    }
  | {
      type: "click-row-containing";
      text: string;
      description?: string;
    }
  | {
      type: "click-cell";
      columnHeader: string;
      rowText?: string | null;
      offsetX?: number;
      offsetY?: number;
      description?: string;
    }
  | {
      type: "fill-selector";
      selector: string;
      value: string;
      clear?: boolean;
      description?: string;
    }
  | {
      type: "keyboard-type";
      value: string;
      clearFirst?: boolean;
      description?: string;
    }
  | {
      type: "press";
      key: string;
      description?: string;
    }
  | {
      type: "set-time";
      label: "start" | "ende" | "unknown";
      value: string;
      description?: string;
    }
  | {
      type: "set-checkbox";
      selector?: string | null;
      label?: string | null;
      value: boolean;
      description?: string;
    }
  | {
      type: "select-option";
      label?: string | null;
      selector?: string | null;
      value: string;
      description?: string;
    }
  | {
      type: "wait";
      ms: number;
      description?: string;
    };

export type ActionPlan = {
  stepId: number;
  step: string;
  goal: string;
  targetType:
    | "normal-input"
    | "editable-table-cell"
    | "button"
    | "icon-button"
    | "table-row"
    | "time-field"
    | "date-field"
    | "dropdown"
    | "checkbox-switch"
    | "unknown";
  confidence: number;
  reasoningShort: string;
  actions: PrimitiveAction[];
  validation: {
    type:
      | "text-or-input-contains"
      | "url-changed"
      | "row-opened"
      | "time-equals"
      | "checkbox-equals"
      | "none";
    value?: string | null;
    label?: string | null;
  };
};