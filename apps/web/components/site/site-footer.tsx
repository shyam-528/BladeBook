import Link from "next/link";

import { t } from "@/lib/messages";
import { shop } from "@/lib/shop";
import { policyLinks, siteNavLinks } from "@/lib/site-links";

/**
 * Footer: real contact facts and the full link set, which also serves as the
 * mobile navigation while the header navigation is collapsed. Ink surface
 * with Cream text (16:1), so the focus ring switches to Brass.
 */
export function SiteFooter() {
  return (
    <footer className="surface-dark border-t border-cream/20 bg-ink text-cream">
      <div className="mx-auto grid w-full max-w-content gap-8 px-gutter py-10 sm:px-gutter-md lg:grid-cols-[1.5fr_1fr_1fr] lg:gap-12 lg:px-gutter-lg">
        <div className="flex flex-col gap-3">
          <p className="font-heading text-h2 text-cream">{shop.name}</p>
          <address className="flex flex-col gap-1 text-small text-cream/80 not-italic">
            <span>{shop.address}</span>
            <a
              href={shop.phoneHref}
              className="inline-flex min-h-touch w-fit items-center underline-offset-4 hover:text-cream hover:underline"
            >
              {shop.phoneDisplay}
            </a>
            <a
              href={shop.whatsappHref}
              className="inline-flex min-h-touch w-fit items-center underline-offset-4 hover:text-cream hover:underline"
            >
              {t("site.actions.whatsapp")}
            </a>
          </address>
          <p className="text-small text-cream/80">
            {t("site.footer.hours", { hours: shop.hours, closedDay: shop.closedDay })}
          </p>
        </div>

        <nav aria-label={t("site.footer.exploreLabel")} className="flex flex-col gap-3">
          <h2 className="font-sans text-label font-medium text-cream">
            {t("site.footer.exploreLabel")}
          </h2>
          <ul className="flex flex-col gap-2">
            {siteNavLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="inline-flex min-h-touch min-w-touch items-center text-small text-cream/80 underline-offset-4 hover:text-cream hover:underline"
                >
                  {t(link.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label={t("site.footer.policiesLabel")} className="flex flex-col gap-3">
          <h2 className="font-sans text-label font-medium text-cream">
            {t("site.footer.policiesLabel")}
          </h2>
          <ul className="flex flex-col gap-2">
            {policyLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="inline-flex min-h-touch min-w-touch items-center text-small text-cream/80 underline-offset-4 hover:text-cream hover:underline"
                >
                  {t(link.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
