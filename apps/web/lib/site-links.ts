import type { MessageKey } from "@/lib/messages";

export type SiteLink = {
  href: string;
  /** Catalogue key, so the label can be translated later. */
  labelKey: MessageKey;
};

/**
 * Primary storefront routes shared by the header, footer and mobile bar.
 * The Services, Barbers, Gallery and Contact pages arrive in later Phase 2
 * tasks; until then their links resolve through Next's not-found page.
 */
export const siteNavLinks = [
  { href: "/", labelKey: "site.nav.home" },
  { href: "/services", labelKey: "site.nav.services" },
  { href: "/barbers", labelKey: "site.nav.barbers" },
  { href: "/gallery", labelKey: "site.nav.gallery" },
  { href: "/contact", labelKey: "site.nav.contact" },
] as const satisfies readonly SiteLink[];

/** Policy pages. Approved policy text is still missing, so each route shows
 * an honest "being updated" page instead of invented legal copy. */
export const policyLinks = [
  { href: "/policies/privacy", labelKey: "site.policies.privacy" },
  { href: "/policies/cancellation", labelKey: "site.policies.cancellation" },
  { href: "/policies/refund", labelKey: "site.policies.refund" },
  { href: "/policies/terms", labelKey: "site.policies.terms" },
] as const satisfies readonly SiteLink[];
