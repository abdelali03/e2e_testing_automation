import { Page } from "playwright";
import { ElementKind, SelectorCandidate, UIElement, UIModel } from "./types.js";

function normalize(text: string | null | undefined) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function short(text: string | null | undefined, max = 200) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function guessKind(tag: string, role: string | null, type: string | null): ElementKind {
  const t = tag.toLowerCase();
  const r = normalize(role);
  const inputType = normalize(type);

  if (t === "input" && inputType === "password") return "password";
  if (t === "input") return "input";
  if (t === "textarea") return "textarea";
  if (t === "select") return "select";
  if (t === "button" || r === "button") return "button";
  if (t === "a" || r === "link") return "link";
  if (r === "combobox") return "combobox";
  if (r === "option") return "option";
  if (r === "checkbox") return "checkbox";
  if (r === "switch") return "switch";
  if (r === "radio") return "radio";
  if (r === "spinbutton") return "spinbutton";
  if (r === "row") return "row";
  if (r === "cell" || r === "gridcell") return "cell";
  if (r === "dialog") return "dialog";

  return "unknown";
}

async function readAccessibilityTree(page: Page) {
  try {
    const client = await page.context().newCDPSession(page);
    const result = await client.send("Accessibility.getFullAXTree");

    return (result.nodes || [])
      .map((node: any) => ({
        role: node.role?.value || null,
        name: node.name?.value || null,
        value: node.value?.value || null,
      }))
      .filter((n: any) => n.role || n.name || n.value)
      .slice(0, 800);
  } catch {
    return [];
  }
}

function makeAxQueues(axNodes: Array<{ role: string | null; name: string | null; value: string | null }>) {
  const queues: Record<string, string[]> = {
    textbox: [],
    button: [],
    link: [],
    combobox: [],
    option: [],
    checkbox: [],
    switch: [],
    radio: [],
    spinbutton: [],
  };

  for (const node of axNodes) {
    const role = normalize(node.role);
    const name = short(node.name, 120);

    if (!name) continue;

    if (queues[role]) {
      queues[role].push(name);
    }
  }

  return queues;
}

function axRoleForKind(kind: ElementKind) {
  if (kind === "input" || kind === "password" || kind === "textarea") return "textbox";
  if (kind === "button") return "button";
  if (kind === "link") return "link";
  if (kind === "select" || kind === "combobox") return "combobox";
  if (kind === "option") return "option";
  if (kind === "checkbox") return "checkbox";
  if (kind === "switch") return "switch";
  if (kind === "radio") return "radio";
  if (kind === "spinbutton") return "spinbutton";
  return null;
}

function inferLabelFromAttributes(el: any, kind: ElementKind) {
  const meta = normalize(
    [
      el.id,
      el.name,
      el.testId,
      el.ariaLabel,
      el.placeholder,
      el.type,
      el.rawLabel,
    ]
      .filter(Boolean)
      .join(" ")
  );

  /*
    Order matters:
    repeat-password must be checked before password.
  */
  if (
    meta.includes("password-repeat") ||
    meta.includes("repeat-password") ||
    meta.includes("repeat password") ||
    meta.includes("passwort wiederholen") ||
    meta.includes("wiederholen")
  ) {
    return "Passwort wiederholen";
  }

  if (
    meta === "password" ||
    meta.includes(" password ") ||
    meta.includes("#password") ||
    meta.includes("passwort")
  ) {
    return "Passwort";
  }

  if (meta.includes("username") || meta.includes("user")) return "Benutzername / E-Mail";
  if (meta.includes("email") || meta.includes("mail")) return "E-Mail-Adresse";
  if (meta.includes("first") || meta.includes("vorname")) return "Vorname";
  if (meta.includes("last") || meta.includes("nachname")) return "Nachname";
  if (meta.includes("experience") || meta.includes("erfahrungsstufe")) return "Erfahrungsstufe";
  if (meta.includes("description") || meta.includes("beschreibung")) return "Beschreibung";
  if (meta.includes("date") || meta.includes("datum")) return "Datum";

  if (kind === "link" || kind === "button" || kind === "option") {
    if (short(el.text, 80)) return short(el.text, 80);
  }

  return null;
}

function cleanLabel(args: {
  rawLabel: string | null;
  axName: string | null;
  element: any;
  kind: ElementKind;
}) {
  const { rawLabel, axName, element, kind } = args;

  const attrLabel = inferLabelFromAttributes(element, kind);

  if (kind === "link" || kind === "button" || kind === "option") {
    return short(element.text || axName || attrLabel || rawLabel, 80) || null;
  }

  if (
    kind === "input" ||
    kind === "password" ||
    kind === "textarea" ||
    kind === "select" ||
    kind === "combobox"
  ) {
    /*
      DOM attributes/direct labels are safer for known fields.
      AX queue order can shift, especially with repeated textboxes/password fields.
    */
    if (attrLabel) return attrLabel;

    const cleanedRawLabel = short(rawLabel, 200);
    const normalizedRawLabel = normalize(cleanedRawLabel);

    if (
      normalizedRawLabel.includes("passwort wiederholen") ||
      normalizedRawLabel.includes("repeat password")
    ) {
      return "Passwort wiederholen";
    }

    if (
      normalizedRawLabel.includes("passwort") ||
      normalizedRawLabel.includes("password")
    ) {
      return "Passwort";
    }

    if (
      normalizedRawLabel.includes("benutzername") ||
      normalizedRawLabel.includes("e-mail")
    ) {
      return "Benutzername / E-Mail";
    }

    if (normalizedRawLabel.includes("vorname")) return "Vorname";
    if (normalizedRawLabel.includes("nachname")) return "Nachname";
    if (normalizedRawLabel.includes("erfahrungsstufe")) return "Erfahrungsstufe";
    if (normalizedRawLabel.includes("beschreibung")) return "Beschreibung";
    if (normalizedRawLabel.includes("datum")) return "Datum";

    if (axName && axName.length <= 80) return axName;

    return cleanedRawLabel && cleanedRawLabel.length <= 80
      ? cleanedRawLabel
      : null;
  }

  return short(axName || attrLabel || rawLabel || element.text, 120) || null;
}

export async function buildUIModel(page: Page): Promise<UIModel> {
  const axNodes = await readAccessibilityTree(page);
  const axQueues = makeAxQueues(axNodes);
  const axCounters: Record<string, number> = {};

  const dom = await page.evaluate(`
(() => {
  function norm(s) {
    return String(s || "").replace(/\\s+/g, " ").trim();
  }

  function simpleCssEscape(value) {
    return String(value || "")
      .replace(/\\\\/g, "\\\\\\\\")
      .replace(/"/g, "\\\\\\"")
      .replace(/'/g, "\\\\'");
  }

  function isVisible(el) {
    var style = window.getComputedStyle(el);
    var rect = el.getBoundingClientRect();

    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) !== 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  }

  function getOwnText(el) {
    return norm(el.innerText || el.textContent || "");
  }

  function directLabelText(el) {
    var parts = [];

    var aria = el.getAttribute("aria-label");
    if (aria) parts.push(aria);

    var labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      labelledBy.split(/\\s+/).forEach(function(id) {
        var labelEl = document.getElementById(id);
        if (labelEl) {
          parts.push(norm(labelEl.innerText || labelEl.textContent));
        }
      });
    }

    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      var labels = el.labels;
      if (labels) {
        Array.from(labels).forEach(function(label) {
          var txt = norm(label.innerText || label.textContent);
          if (txt && txt.length <= 80) parts.push(txt);
        });
      }
    }

    var placeholder = el.getAttribute("placeholder");
    if (placeholder) parts.push(placeholder);

    var title = el.getAttribute("title");
    if (title) parts.push(title);

    /*
      Only use nearby sibling text, not complete parent text.
      Parent text caused labels like:
      "Benutzername ... Passwort ... Registrieren ANMELDEN"
    */
    var prev = el.previousElementSibling;
    if (prev) {
      var prevText = norm(prev.innerText || prev.textContent);
      if (prevText && prevText.length <= 80) parts.push(prevText);
    }

    var parent = el.parentElement;
    if (parent) {
      var labelInsideParent = parent.querySelector("label");
      if (labelInsideParent) {
        var parentLabel = norm(labelInsideParent.innerText || labelInsideParent.textContent);
        if (parentLabel && parentLabel.length <= 80) parts.push(parentLabel);
      }
    }

    var ownText = getOwnText(el);
    if (ownText && ownText.length <= 80) {
      parts.push(ownText);
    }

    return Array.from(new Set(parts.filter(Boolean))).join(" ");
  }

  function getAncestorText(el) {
    var current = el;
    var texts = [];

    for (var i = 0; i < 5 && current; i++) {
      var role = current.getAttribute("role");
      var tag = current.tagName.toLowerCase();

      if (
        role === "row" ||
        role === "dialog" ||
        tag === "tr" ||
        tag === "form" ||
        tag === "section" ||
        tag === "main"
      ) {
        var text = norm(current.innerText || current.textContent);
        if (text) texts.push(text.slice(0, 400));
      }

      current = current.parentElement;
    }

    return texts.join(" | ");
  }

  function isOccluded(el) {
    var rect = el.getBoundingClientRect();

    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return false;
    }

    var x = rect.left + rect.width / 2;
    var y = rect.top + rect.height / 2;

    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) {
      return false;
    }

    var top = document.elementFromPoint(x, y);

    if (!top) return false;

    return !(top === el || el.contains(top) || top.contains(el));
  }

  function uniqueSelector(el) {
    var testId = el.getAttribute("data-testid");
    if (testId) return '[data-testid="' + simpleCssEscape(testId) + '"]';

    if (el.id) return "#" + simpleCssEscape(el.id);

    var name = el.getAttribute("name");
    if (name) return el.tagName.toLowerCase() + '[name="' + simpleCssEscape(name) + '"]';

    var aria = el.getAttribute("aria-label");
    if (aria) {
      return el.tagName.toLowerCase() + '[aria-label="' + simpleCssEscape(aria) + '"]';
    }

    return null;
  }

  var query = [
    "input",
    "textarea",
    "select",
    "button",
    "a",
    "[role='button']",
    "[role='link']",
    "[role='combobox']",
    "[role='listbox']",
    "[role='option']",
    "[role='checkbox']",
    "[role='switch']",
    "[role='radio']",
    "[role='spinbutton']",
    "[role='row']",
    "[role='cell']",
    "[role='gridcell']",
    "[role='dialog']",
    "[contenteditable='true']"
  ].join(",");

  var nodes = Array.from(document.querySelectorAll(query));

  return nodes.map(function(el, index) {
    var uid = "el_" + String(index + 1).padStart(4, "0");
    el.setAttribute("data-agent-uid", uid);

    var rect = el.getBoundingClientRect();
    var tag = el.tagName.toLowerCase();
    var role = el.getAttribute("role");
    var type = el.getAttribute("type");
    var rawLabel = directLabelText(el);
    var text = getOwnText(el);
    var id = el.getAttribute("id");
    var name = el.getAttribute("name");
    var testId = el.getAttribute("data-testid");
    var ariaLabel = el.getAttribute("aria-label");
    var placeholder = el.getAttribute("placeholder");

    var disabled =
      el.disabled === true ||
      el.getAttribute("disabled") !== null ||
      el.getAttribute("aria-disabled") === "true";

    var candidates = [
      {
        type: "css",
        value: '[data-agent-uid="' + uid + '"]',
        score: 100,
        reason: "runtime uid"
      }
    ];

    var stable = uniqueSelector(el);
    if (stable) {
      candidates.push({
        type: "css",
        value: stable,
        score: 95,
        reason: "stable selector"
      });
    }

    if (rawLabel && rawLabel.length <= 120) {
      candidates.push({
        type: "label",
        value: rawLabel,
        score: 75,
        reason: "direct label"
      });
    }

    if (role && rawLabel && rawLabel.length <= 120) {
      candidates.push({
        type: "role",
        role: role,
        name: rawLabel,
        value: role + "|" + rawLabel,
        score: 70,
        reason: "role + direct label"
      });
    }

    if (text && text.length <= 80) {
      candidates.push({
        type: "text",
        value: text,
        score: 60,
        reason: "visible text"
      });
    }

    var options = [];
    if (el instanceof HTMLSelectElement) {
      options = Array.from(el.options).map(function(o) {
        return norm(o.textContent);
      });
    }

    var value = null;

    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      value = el.value || "";
    } else {
      value =
        el.getAttribute("aria-valuetext") ||
        el.getAttribute("aria-valuenow") ||
        el.getAttribute("aria-checked") ||
        null;
    }

    return {
      uid: uid,
      tag: tag,
      role: role,
      type: type,
      rawLabel: rawLabel || null,
      text: text || null,
      value: value,
      placeholder: placeholder,
      name: name,
      id: id,
      testId: testId,
      ariaLabel: ariaLabel,
      enabled: !disabled,
      visible: isVisible(el),
      occluded: isOccluded(el),
      options: options,
      ancestorText: getAncestorText(el),
      box: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height
      },
      selectorCandidates: candidates
    };
  });
})()
`);

  const elements: UIElement[] = dom
    .map((el: any) => {
      const kind = guessKind(el.tag, el.role, el.type);
      const axRole = axRoleForKind(kind);

      let axName: string | null = null;

      if (axRole && axQueues[axRole]) {
        const index = axCounters[axRole] || 0;
        axName = axQueues[axRole][index] || null;
        axCounters[axRole] = index + 1;
      }

      const label = cleanLabel({
        rawLabel: el.rawLabel,
        axName,
        element: el,
        kind,
      });

      const selectorCandidates: SelectorCandidate[] = el.selectorCandidates.map(
        (c: any) => ({
          type: c.type,
          value: c.value,
          role: c.role,
          name: c.name,
          score: c.score,
          reason: c.reason,
        })
      );

      if (label) {
        selectorCandidates.push({
          type: "label",
          value: label,
          score: 92,
          reason: "clean fused label",
        });

        if (axRole) {
          selectorCandidates.push({
            type: "role",
            value: `${axRole}|${label}`,
            role: axRole,
            name: label,
            score: 88,
            reason: "AX role + clean label",
          });
        }
      }

      return {
        uid: el.uid,
        kind,
        tag: el.tag,
        role: el.role || axRole || null,
        label,
        text: short(el.text) || null,
        value: el.value,
        placeholder: el.placeholder,
        name: el.name,
        id: el.id,
        testId: el.testId,
        ariaLabel: el.ariaLabel,
        enabled: el.enabled,
        visible: el.visible,
        occluded: el.occluded,
        options: el.options || [],
        box: el.box,
        ancestorText: short(el.ancestorText, 500),
        selectorCandidates,
        source: {
          dom: true,
          ax: !!axName,
          stagehand: false,
        },
      } satisfies UIElement;
    })
    .filter((el: UIElement) => el.visible);

  const bodyText = await page.locator("body").innerText().catch(() => "");

  return {
    url: page.url(),
    title: await page.title().catch(() => ""),
    createdAt: new Date().toISOString(),
    textPreview: short(bodyText, 1000),
    elements,
    axNodes,
  };
}

export function printUIModel(model: UIModel) {
  console.log(
    "🔎 UI Model:",
    JSON.stringify(
      {
        url: model.url,
        title: model.title,
        count: model.elements.length,
        elements: model.elements.map((e) => ({
          uid: e.uid,
          kind: e.kind,
          label: e.label,
          text: e.text,
          value: e.value,
          options: e.options,
          role: e.role,
          enabled: e.enabled,
          occluded: e.occluded,
          source: e.source,
          candidates: e.selectorCandidates.slice(0, 5).map((c) => c.value),
        })),
      },
      null,
      2
    )
  );
}