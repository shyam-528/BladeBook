"use client";

import { useT } from "@/lib/messages/customer";
import { type MessageKey } from "@/lib/messages";
import { shop } from "@/lib/shop";

/**
 * Owner-input markers are development aids (docs/UX-JOURNEYS.md §8.2): they
 * say which policy facts still need the owner or a lawyer. They must never
 * reach production, so `OwnerInput` swaps them for an honest "being updated"
 * note with the real contact routes. The colon is optional so a marker
 * written as "[OWNER INPUT NEEDED]" cannot slip through.
 */
const OWNER_INPUT_PATTERN = /\[OWNER(?:\/LEGAL)? INPUT NEEDED/;

/** True when a catalogue string still contains a development marker. */
export function hasOwnerInput(text: string): boolean {
  return OWNER_INPUT_PATTERN.test(text);
}

export interface OwnerInputProps {
  /** Catalogue key of the policy sentence. */
  messageKey: MessageKey;
  /**
   * NODE_ENV of the running process. Passed in so the marker gate is
   * deterministic and both branches can be unit-tested.
   */
  nodeEnv: string | undefined;
}

/**
 * One policy sentence that may still be waiting for owner input: the marked
 * draft in development and test, an honest contact note in production.
 */
export function OwnerInput({ messageKey, nodeEnv }: OwnerInputProps) {
  const t = useT();
  const text = t(messageKey);

  if (nodeEnv !== "production" || !hasOwnerInput(text)) {
    return <p>{text}</p>;
  }

  return (
    <p>
      {t("site.policies.common.updatingNote")}{" "}
      <a className="underline underline-offset-4" href={shop.phoneHref}>
        {shop.phoneDisplay}
      </a>{" "}
      ·{" "}
      <a className="underline underline-offset-4" href={shop.whatsappHref}>
        {t("site.actions.whatsapp")}
      </a>
    </p>
  );
}
