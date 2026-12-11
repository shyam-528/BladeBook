import type { MessageKey } from "@/lib/messages";

export type SiteLink = {
  href: string;
  /** Catalogue key, so the label can be translated later. */
  labelKey: MessageKey;
};

/**
 * Primary storefront routes shared by the header, footer and mobile bar.
 * Each href is a real page under app/(site).
 */
export const siteNavLinks = [
  { href: "/", labelKey: "site.nav.home" },
  { href: "/services", labelKey: "site.nav.services" },
  { href: "/barbers", labelKey: "site.nav.barbers" },
  { href: "/gallery", labelKey: "site.nav.gallery" },
  { href: "/contact", labelKey: "site.nav.contact" },
] as const satisfies readonly SiteLink[];

/** Policy pages. Each route shows a clearly marked draft until the owner
 * and legal review approve the text (docs/UX-JOURNEYS.md §3.5). */
export const policyLinks = [
  { href: "/policies/privacy", labelKey: "site.policies.privacy.title" },
  { href: "/policies/cancellation", labelKey: "site.policies.cancellation.title" },
  { href: "/policies/refund", labelKey: "site.policies.refund.title" },
  { href: "/policies/terms", labelKey: "site.policies.terms.title" },
] as const satisfies readonly SiteLink[];
