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
