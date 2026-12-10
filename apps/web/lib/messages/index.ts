import { en } from "./en";

/**
 * Message catalogue loader.
 *
 * English is the only catalogue for now. To add Tamil later:
 *   1. Create ./ta.ts whose object satisfies `Messages`.
 *   2. Register it in `catalogues` below.
 *   3. Wrap Tamil UI in an element with lang="ta"; the font stack already
 *      falls back to Noto Sans Tamil.
 */
export { en };

/** Widens the literal English strings to `string` so translations can differ. */
type WidenLeaves<T> = {
  [K in keyof T]: T[K] extends string ? string : WidenLeaves<T[K]>;
};

export type Messages = WidenLeaves<typeof en>;

type LeafPaths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${LeafPaths<T[K]>}`;
}[keyof T & string];

/** Dotted key of every message, e.g. "home.hero.title" or "states.error.retry". */
export type MessageKey = LeafPaths<Messages>;

export type MessageValues = Record<string, string | number>;

/** Every locale registered for the app. Tamil will be added here later. */
export const catalogues = { en } satisfies Record<string, Messages>;

export type Locale = keyof typeof catalogues;

export const defaultLocale: Locale = "en";

/** The catalogue currently used by `t()`. */
export const messages: Messages = catalogues[defaultLocale];

function resolve(catalogue: Messages, key: string): string | undefined {
  let current: unknown = catalogue;

  for (const part of key.split(".")) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }

  return typeof current === "string" ? current : undefined;
}

/**
 * Looks up a message in a catalogue and fills `{placeholder}` values.
 * A missing key returns the key itself (and warns outside production) so the
 * UI never renders an empty string.
 */
export function translate(catalogue: Messages, key: MessageKey, values?: MessageValues): string {
  const template = resolve(catalogue, key);

  if (template === undefined) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(`[messages] Missing message for key "${key}".`);
    }
    return key;
  }

  if (values === undefined) {
    return template;
  }

  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : String(value);
  });
}

/** Shorthand for the active (currently English) catalogue. */
export function t(key: MessageKey, values?: MessageValues): string {
  return translate(messages, key, values);
}
