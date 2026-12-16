/**
 * Outbox message keys (Phase 5 T1).
 *
 * The dedupe key is the unique message key from docs/SPEC.md §8: it starts
 * with the automation rule code, then the appointment (or `none`) and the
 * entity that caused the message, e.g.
 * `a12_payment_receipt:<appointment>:<payment>`.
 *
 * The worker resolves the rule (its on/off switch) from this prefix. A key
 * without a rule prefix is still processed: the message itself carries
 * everything needed to send it.
 */

const RULE_CODE = /^[a-z][a-z0-9_]*$/;

/** The rule code at the start of a dedupe key, or null. */
export function ruleCodeFromDedupeKey(dedupeKey: string): string | null {
  const [prefix] = dedupeKey.split(":");
  const code = prefix?.trim() ?? "";

  return RULE_CODE.test(code) ? code : null;
}
