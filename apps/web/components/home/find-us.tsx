"use client";
import { MapPin, MessageCircle, Phone } from "lucide-react";
import { SectionHeading } from "@/components/home/section-heading";
import { useT, useShopText } from "@/lib/messages/customer";
import { shop } from "@/lib/shop";

/** Directions always use the verified address until the shop supplies a map pin. */
export function FindUsSection() {
  const t = useT();
  const facts = useShopText();
  return (
    <section aria-labelledby="find-us-heading">
      <SectionHeading id="find-us-heading" title={t("home.findUs.heading")} />
      <div className="visit-columns">
        <div>
          <h3>{shop.name}</h3>
          <address>{facts.address}</address>
          <a href={shop.directionsHref}>
            <MapPin aria-hidden="true" />
            {t("home.findUs.directions")}
          </a>
        </div>
        <div>
          <h3>{t("home.findUs.hoursHeading")}</h3>
          <ul>
            <li>{t("home.findUs.hoursOpen")}</li>
            <li>{t("home.findUs.hoursClosed")}</li>
          </ul>
        </div>
        <div>
          <h3>{t("home.findUs.contactHeading")}</h3>
          <a href={shop.phoneHref}>
            <Phone aria-hidden="true" />
            {t("home.findUs.call")}
          </a>
          <a href={shop.whatsappHref}>
            <MessageCircle aria-hidden="true" />
            {t("home.findUs.whatsapp")}
          </a>
        </div>
      </div>
    </section>
  );
}
