"use client";

import Link from "next/link";
import { ShopMark } from "./shop-mark";

import { useT, useShopText } from "@/lib/messages/customer";
import { shop } from "@/lib/shop";
import { policyLinks, siteNavLinks } from "@/lib/site-links";

/**
 * Footer: real contact facts and the full link set, which also serves as the
 * mobile navigation while the header navigation is collapsed. Ink surface
 * with Cream text (16:1), so the focus ring switches to Brass.
 */
export function SiteFooter() {
  const t = useT();
  const facts = useShopText();
  return (
    <footer className="shop-footer surface-dark">
      <div className="shop-wrap footer-columns">
        <div className="footer-info">
          <p className="shop-wordmark">
            <ShopMark />
          </p>
          <address className="flex flex-col gap-1 text-small text-cream/80 not-italic">
            <span>{facts.address}</span>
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
        </div>
        <div className="footer-hours">
          <h2>{t("display.hours")}</h2>
          <p className="text-small text-cream/80">
            {t("site.footer.hours", { hours: facts.hours, closedDay: facts.closedDay })}
          </p>
          <Link href="/book" className="classic-action">
            {t("display.reserve")}
          </Link>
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
            <li>
              <Link
                href="/my-bookings"
                className="inline-flex min-h-touch items-center text-small text-cream/80 hover:underline"
              >
                {t("myBookings.title")}
              </Link>
            </li>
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
      <div className="shop-wrap footer-tail">
        <span>© {shop.name}</span>
        <a href="https://www.pexels.com/" rel="noreferrer">
          {t("display.credit")}
        </a>
      </div>
    </footer>
  );
}
