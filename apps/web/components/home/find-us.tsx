import { Clock, MapPin, MessageCircle, Phone } from "lucide-react";

import { SectionHeading } from "@/components/home/section-heading";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/messages";
import { shop } from "@/lib/shop";

export interface FindUsSectionProps {
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
}

/**
 * Location, hours and contact, in that order (docs/SPEC.md §9). The map pin is
 * not verified yet (docs/UX-JOURNEYS.md §9 Q4), so outside production a
 * labelled placeholder stands in and the Directions action searches the known
 * address. Hours are the verified shop facts from "@/lib/shop".
 */
export function FindUsSection({ nodeEnv }: FindUsSectionProps) {
  return (
    <section aria-labelledby="find-us-heading" className="flex flex-col gap-4">
      <SectionHeading id="find-us-heading" title={t("home.findUs.heading")} />

      <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr] lg:gap-8">
        <div className="flex flex-col items-start gap-4">
          {nodeEnv !== "production" ? (
            <div className="flex min-h-40 w-full items-center justify-center rounded-lg border border-dashed border-muted-foreground/60 bg-muted p-4 text-center text-caption text-muted-foreground">
              {t("home.findUs.mapPlaceholder")}
            </div>
          ) : null}

          <address className="flex items-start gap-2 text-small text-muted-foreground not-italic">
            <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{shop.address}</span>
          </address>

          <Button asChild variant="outline">
            <a href={shop.directionsHref}>
              <MapPin aria-hidden="true" />
              {t("home.findUs.directions")}
            </a>
          </Button>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-1">
          <div className="flex flex-col gap-2">
            <h3 className="font-sans text-label font-medium text-foreground">
              {t("home.findUs.hoursHeading")}
            </h3>
            <ul className="flex flex-col gap-1 text-small text-muted-foreground">
              <li className="flex items-center gap-2">
                <Clock aria-hidden="true" className="size-4 shrink-0" />
                {t("home.findUs.hoursOpen")}
              </li>
              <li className="pl-6">{t("home.findUs.hoursClosed")}</li>
            </ul>
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="font-sans text-label font-medium text-foreground">
              {t("home.findUs.contactHeading")}
            </h3>
            <ul className="flex flex-col gap-1">
              <li>
                <a
                  href={shop.phoneHref}
                  className="inline-flex min-h-touch items-center gap-2 text-small text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  <Phone aria-hidden="true" className="size-4 shrink-0" />
                  {t("home.findUs.call")}
                </a>
              </li>
              <li>
                <a
                  href={shop.whatsappHref}
                  className="inline-flex min-h-touch items-center gap-2 text-small text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  <MessageCircle aria-hidden="true" className="size-4 shrink-0" />
                  {t("home.findUs.whatsapp")}
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
