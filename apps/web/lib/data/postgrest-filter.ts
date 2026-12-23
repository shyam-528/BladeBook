/**
 * Helpers for building PostgREST filters from user input.
 *
 * `like`/`ilike` treat `%` and `_` as wildcards and `\` as the escape
 * character. A rule code typed into a filter must be matched literally, so it
 * is escaped before it is interpolated into a pattern.
 */

/** Escapes LIKE wildcards so a user-supplied value is matched literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}
