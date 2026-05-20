export type ElementKind =
  | "input"
  | "password"
  | "textarea"
  | "contenteditable"
  | "button"
  | "link"
  | "select"
  | "combobox"
  | "option"
  | "checkbox"
  | "switch"
  | "radio"
  | "spinbutton"
  | "table"
  | "row"
  | "cell"
  | "dialog"
  | "unknown";

export type SelectorCandidate = {
  type: "css" | "role" | "label" | "text" | "nth" | "dom-nearest-label";
  value: string;
  role?: string;
  name?: string;
  score: number;
  reason: string;
};

export type ElementBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type UIElement = {
  uid: string;
  kind: ElementKind;
  tag: string;
  role: string | null;
  label: string | null;
  text: string | null;
  value: string | null;
  placeholder: string | null;
  name: string | null;
  id: string | null;
  testId: string | null;
  ariaLabel: string | null;
  enabled: boolean;
  visible: boolean;
  occluded: boolean;
  options: string[];
  box: ElementBox | null;
  ancestorText: string;
  selectorCandidates: SelectorCandidate[];
  source: {
    dom: boolean;
    ax: boolean;
    stagehand: boolean;
  };
};

export type UIModel = {
  url: string;
  title: string;
  createdAt: string;
  textPreview: string;
  elements: UIElement[];
  axNodes: Array<{
    role: string | null;
    name: string | null;
    value: string | null;
  }>;
};

export type OperationType =
  | "fill-text"
  | "fill-password"
  | "click-link"
  | "click-button"
  | "open-dropdown"
  | "select-option"
  | "set-time"
  | "set-date"
  | "click-table-row"
  | "fill-editable-cell"
  | "set-switch"
  | "upload-file"
  | "unknown";

export type Operation = {
  stepId: number;
  instruction: string;
  type: OperationType;
  targetLabel: string | null;
  targetKind: ElementKind | null;
  value: string | null;
  confidence: number;
  reason: string;
};

export type ResolvedTarget = {
  element: UIElement;
  confidence: number;
  reason: string;
};

export type ExecutionResult = {
  success: boolean;
  strategy: string;
  selector?: string | null;
  value?: string | null;
  error?: string | null;
};

export type ValidationResult = {
  success: boolean;
  reason: string;
  actual?: string | null;
  expected?: string | null;
};

export type TestStep = {
  id: number;
  instruction: string;
};