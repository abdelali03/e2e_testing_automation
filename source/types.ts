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
  | "validation"
  | "unknown";

export type Strategy =
  | "selector-cache"
  | "playwright"
  | "playwright-keyboard"
  | "playwright-testid"
  | "playwright-role"
  | "browser-use-full-task"
  | "validator";

export type TestStep = {
  id: number;
  instruction: string;
  type?: StepType;
};

export type PlannedScenario = {
  name: string;
  steps: TestStep[];
};

export type UiSnapshot = {
  url: string;
  title: string;
  visibleTextPreview: string;
  inputs: Array<{
    index: number;
    selector: string;
    value: string | null;
    placeholder: string | null;
    name: string | null;
    type: string | null;
  }>;
  buttons: Array<{
    index: number;
    text: string;
  }>;
  links: Array<{
    index: number;
    text: string;
  }>;
  spinbuttons: Array<{
    index: number;
    value: string | null;
    text: string;
  }>;
  timeFields: Array<{
    label: "start" | "ende";
    hourIndex: number;
    minuteIndex: number;
    hourValue: string | null;
    minuteValue: string | null;
  }>;
};

export type CachedSelector = {
  key: string;
  urlPattern: string;
  stepText: string;
  selector: string;
  method: string;
  value?: string;
  successCount: number;
  failureCount: number;
  createdAt: string;
  lastUsedAt: string;
};

export type ActionLog = {
  stepId: number;
  step: string;
  stepType: StepType;
  attempt: number;
  strategy: Strategy;
  success: boolean;
  selector?: string;
  value?: string;
  error?: string;
  durationMs: number;
};

export type AgentReport = {
  scenarioName: string;
  mode: AgentMode;
  provider: string;
  stagehandModel: string;
  browserUseModel: string;
  appUrl: string;
  success: boolean;
  totalSteps: number;
  completedSteps: number;
  failedSteps: number;
  retryCount: number;
  cacheHitCount: number;
  cacheMissCount: number;
  durationMs: number;
  validation: null | Record<string, unknown>;
  browserUseResult: null | Record<string, unknown>;
  actions: ActionLog[];
  errors: Array<Record<string, unknown>>;
};