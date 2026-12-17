/**
 * Message template rendering (Phase 5 T1).
 *
 * Templates are plain text with `{{ variable }}` placeholders
 * (message_templates.body). Rendering is all-or-nothing: if any placeholder has
 * no value, nothing is sent. Sending a customer a message containing
 * "{{customer_name}}" would be worse than not sending it, so the worker
 * dead-letters the row with the missing names instead.
 *
 * Pure and deterministic: no clock, no database.
 */

export type RenderResult =
  | { status: "ok"; text: string }
  | { status: "error"; missing: string[] };

/** Ordered values for a provider template's body parameters. */
export type ParameterValuesResult =
  | { status: "ok"; values: string[] }
  | { status: "error"; missing: string[] };

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

/** Placeholder names used by a template, unique, in first-seen order. */
export function templateVariables(body: string): string[] {
  const names = new Set<string>();

  for (const match of body.matchAll(PLACEHOLDER)) {
    const name = match[1];

    if (name !== undefined) {
      names.add(name);
    }
  }

  return [...names];
}

/** How a payload value is written into a message; null means "no usable value". */
function valueToText(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }

  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return null;
}

/**
 * Replaces every `{{ name }}` with `variables[name]`.
 *
 * Missing or null values are reported, not silently blanked. An empty string is
 * a real value and is kept.
 */
export function renderTemplate(
  body: string,
  variables: Record<string, unknown>,
): RenderResult {
  const missing = new Set<string>();

  const text = body.replace(PLACEHOLDER, (placeholder, name: string) => {
    const text = valueToText(variables[name]);

    if (text === null) {
      missing.add(name);
      return placeholder;
    }

    return text;
  });

  return missing.size === 0 ? { status: "ok", text } : { status: "error", missing: [...missing] };
}

/**
 * Values for a provider template's positional body parameters, in the order
 * the provider template declares (`message_templates.variables`).
 *
 * All-or-nothing: a single missing value returns every missing name and no
 * values, so an adapter can never send a template with shifted parameters.
 */
export function orderedTemplateValues(
  order: readonly string[],
  variables: Record<string, unknown>,
): ParameterValuesResult {
  const missing: string[] = [];
  const values: string[] = [];

  for (const name of order) {
    const text = valueToText(variables[name]);

    if (text === null) {
      missing.push(name);
    } else {
      values.push(text);
    }
  }

  return missing.length === 0 ? { status: "ok", values } : { status: "error", missing };
}

export interface TemplateDefinitionIssues {
  /** Placeholders in the body that the declared variables do not list. */
  undeclared: string[];
  /** Declared variables the body never uses. */
  unused: string[];
}

/**
 * Checks that a template's declared parameter order matches its body.
 *
 * A mismatch means the provider template parameters and the rendered text
 * disagree (a shifted or dropped value), so the template needs fixing before
 * it is sent.
 */
export function templateDefinitionIssues(
  body: string,
  declared: readonly string[],
): TemplateDefinitionIssues {
  const used = templateVariables(body);
  const declaredSet = new Set(declared);

  return {
    undeclared: used.filter((name) => !declaredSet.has(name)),
    unused: declared.filter((name) => !used.includes(name)),
  };
}
