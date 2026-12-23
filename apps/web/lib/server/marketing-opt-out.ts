import { findCustomerByMobile, insertAuditLog, upsertConsent } from "@/lib/data/booking";
import { listConsents } from "@/lib/data/customer";

/**
 * Marketing opt-out (Phase 7 T1).
 *
 * One writer for every way a customer stops marketing: the WhatsApp STOP
 * keyword (`source: whatsapp_stop`) and WhatsApp's own "Offers and
 * announcements" stop (`source: whatsapp_preference`, the `user_preferences`
 * webhook). Both revoke only `marketing_messages`; `booking_messages` stays,
 * because service messages about an active booking are a separate
 * transactional purpose (see lib/server/whatsapp-bot.ts).
 *
 * The consent row and its audit entry are both required: if either write
 * fails the caller retries the webhook instead of pretending the opt-out was
 * recorded. The upsert is idempotent, so a retry is safe.
 */

export type MarketingOptOutSource = "whatsapp_stop" | "whatsapp_preference";

export type MarketingOptOutResult =
  | { status: "revoked"; customerId: string }
  /** No customer row for this number: there is no consent to revoke. */
  | { status: "no_customer" }
  | { status: "retry"; reason: string };

export async function revokeMarketingConsent(input: {
  mobile: string;
  source: MarketingOptOutSource;
  now: Date;
}): Promise<MarketingOptOutResult> {
  const customer = await findCustomerByMobile(input.mobile);

  if (customer.status === "error") {
    return { status: "retry", reason: "customer_unavailable" };
  }

  if (customer.data === null) {
    return { status: "no_customer" };
  }

  const consents = await listConsents(customer.data.id);

  if (consents.status === "error") {
    return { status: "retry", reason: "consent_unavailable" };
  }

  const existing = consents.data.find((consent) => consent.type === "marketing_messages");
  const nowIso = input.now.toISOString();

  const saved = await upsertConsent({
    customerId: customer.data.id,
    type: "marketing_messages",
    granted: false,
    source: input.source,
    nowIso,
    // Keep the last grant time; only the revocation moves.
    grantedAtIso: existing?.grantedAt ?? null,
  });

  if (saved.status === "error") {
    return { status: "retry", reason: "consent_unavailable" };
  }

  const audited = await insertAuditLog({
    action: "consent.marketing_stopped",
    entityTable: "consents",
    entityId: customer.data.id,
    actorRole: "whatsapp_customer",
    after: { type: "marketing_messages", granted: false, source: input.source },
  });

  if (audited.status === "error") {
    return { status: "retry", reason: "audit_unavailable" };
  }

  return { status: "revoked", customerId: customer.data.id };
}
