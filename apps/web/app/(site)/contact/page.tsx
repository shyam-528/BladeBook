import { MapPin, MessageCircle, Phone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { DevPlaceholder } from "@/components/dev-placeholder";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";
import { shop } from "@/lib/shop";
import { policyLinks } from "@/lib/site-links";

export const metadata: Metadata = pageMetadata({
  title: t("contact.meta.title"),
  description: t("contact.meta.description"),
  path: "/contact",
});

/**
 * Contact and policies page (docs/SPEC.md §9): call and WhatsApp buttons,
 * directions, the verified address and hours, an honest note about the
 * channels that are still missing, and the policy links. The map pin is not
 * verified yet (docs/UX-JOURNEYS.md §9 Q4), so outside production a labelled
 * placeholder stands in and Directions searches the known address.
 */
export default function ContactPage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-content flex-1 flex-col gap-10 px-gutter py-12 sm:px-gutter-md sm:py-16 lg:px-gutter-lg"
    >
      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("contact.page.title")}
        </h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("contact.page.intro")}</p>
      </header>

      <div className="grid gap-10 lg:grid-cols-2 lg:gap-12">
        <section aria-labelledby="contact-details-heading" className="flex flex-col gap-4">
          <h2 id="contact-details-heading" className="font-heading text-h2 text-foreground">
            {t("contact.contactHeading")}
          </h2>
          <p className="font-heading text-h3 text-foreground">{shop.name}</p>
          <address className="flex items-start gap-2 text-body text-muted-foreground not-italic">
            <MapPin aria-hidden="true" className="mt-1 size-5 shrink-0" />
            <span>{shop.address}</span>
          </address>
          <p>
            <a
              href={shop.phoneHref}
              className="inline-flex min-h-touch items-center gap-2 text-body text-foreground underline-offset-4 hover:underline"
            >
              <Phone aria-hidden="true" className="size-5 shrink-0" />
              {shop.phoneDisplay}
            </a>
          </p>

          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <a href={shop.phoneHref}>
                <Phone aria-hidden="true" />
                {t("contact.actions.call")}
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href={shop.whatsappHref}>
                <MessageCircle aria-hidden="true" />
                {t("contact.actions.whatsapp")}
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href={shop.directionsHref}>
                <MapPin aria-hidden="true" />
                {t("contact.actions.directions")}
              </a>
            </Button>
          </div>

          <DevPlaceholder
            label={t("contact.mapPlaceholder")}
            nodeEnv={process.env.NODE_ENV}
            className="min-h-32 w-full"
          />
        </section>

        <div className="flex flex-col gap-10">
          <section aria-labelledby="contact-hours-heading" className="flex flex-col gap-3">
            <h2 id="contact-hours-heading" className="font-heading text-h2 text-foreground">
              {t("contact.hours.heading")}
            </h2>
            <dl className="flex flex-col text-body">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border py-2">
                <dt className="text-muted-foreground">{t("contact.hours.weekdays")}</dt>
                <dd className="font-medium text-foreground">{shop.hours}</dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <dt className="text-muted-foreground">{shop.closedDay}</dt>
                <dd className="font-medium text-foreground">{t("contact.hours.closed")}</dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="contact-channels-heading" className="flex flex-col gap-3">
            <h2 id="contact-channels-heading" className="font-heading text-h2 text-foreground">
              {t("contact.channels.heading")}
            </h2>
            <p className="max-w-prose text-body text-muted-foreground">
              {t("contact.channels.missing")}
            </p>
          </section>

          <section aria-labelledby="contact-policies-heading" className="flex flex-col gap-3">
            <h2 id="contact-policies-heading" className="font-heading text-h2 text-foreground">
              {t("contact.policies.heading")}
            </h2>
            <p className="max-w-prose text-body text-muted-foreground">
              {t("contact.policies.intro")}
            </p>
            <ul className="flex flex-col gap-1">
              {policyLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="inline-flex min-h-touch items-center text-body text-foreground underline-offset-4 hover:underline"
                  >
                    {t(link.labelKey)}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </main>
  );
}
