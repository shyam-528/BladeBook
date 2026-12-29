"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { OpeningText, useOpening } from "@/components/booking/next-opening";
import type { ServiceSummary } from "@/lib/data/catalogue";
import type { StaffMember } from "@/lib/server/catalogue";
import { useT, useCatalogueLabel } from "@/lib/messages/customer";
import { localDateKey } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { shop } from "@/lib/shop";
import { Ornament } from "@/components/site/shop-mark";

type Barber = Pick<StaffMember, "displayName" | "id" | "serviceIds">;

export function AppointmentPanel({
  services,
  barbers,
}: {
  services: ServiceSummary[];
  barbers: Barber[] | null;
}) {
  const t = useT();
  const label = useCatalogueLabel();
  const [serviceId, chooseService] = useState(services[0]?.id ?? "");
  const [staffId, chooseStaff] = useState("");
  const available = barbers?.filter((barber) => barber.serviceIds.includes(serviceId)) ?? [];
  const opening = useOpening(barbers && serviceId ? [serviceId] : [], staffId);
  const quote = opening.data?.service;
  return (
    <section className="chair-panel surface-dark" aria-labelledby="chair-title">
      <div className="chair-photo">
        <Image fill sizes="(max-width: 700px) 100vw, 45vw" src="/barber/chair.jpg" alt="" />
      </div>
      <div className="chair-copy">
        <h2 id="chair-title">{t("display.chair")}</h2>
        {!barbers || !services.length ? (
          <>
            <p>{t(barbers ? "selection.none" : "booking.service.errorTitle")}</p>
            <a href={shop.phoneHref} className="classic-action">
              {t("site.actions.callShop")}
            </a>
          </>
        ) : (
          <>
            <p>{t("display.pick")}</p>
            <form action="/book" method="get" className="chair-form">
              <label>
                {t("display.service")}
                <select
                  name="service"
                  value={serviceId}
                  onChange={(e) => {
                    chooseService(e.target.value);
                    chooseStaff("");
                  }}
                >
                  {services.map((item) => (
                    <option key={item.id} value={item.id}>
                      {label(item.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("display.barber")}
                <select
                  name={staffId ? "staff" : undefined}
                  value={staffId}
                  onChange={(e) => chooseStaff(e.target.value)}
                >
                  <option value="">{t("booking.time.anyBarber")}</option>
                  {available.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <div className="quote" role="status">
                {opening.data?.next && quote ? (
                  <span>{formatPaise(quote.pricePaise)}</span>
                ) : (
                  <OpeningText opening={opening} />
                )}
              </div>
              {opening.data?.next && (
                <input
                  type="hidden"
                  name="date"
                  value={localDateKey(opening.data.next.startsAt, opening.data.timeZone)}
                />
              )}
              <button type="submit" disabled={!opening.data?.next} className="classic-action">
                {t("display.choose")}
              </button>
            </form>
          </>
        )}
      </div>
    </section>
  );
}

export function PriceList({ services }: { services: ServiceSummary[] }) {
  const t = useT();
  const label = useCatalogueLabel();
  return (
    <section className="home-band menu-band" aria-labelledby="price-heading">
      <div className="shop-wrap">
        <div className="classic-heading">
          <p className="shop-kicker">{t("display.tools")}</p>
          <h2 id="price-heading">{t("display.prices")}</h2>
          <Ornament />
        </div>
        <ul className="price-menu">
          {services.map((service) => (
            <li key={service.id}>
              <Link href={"/book?service=" + encodeURIComponent(service.slug)}>
                <span>{label(service.name)}</span>
                <span aria-hidden="true" className="leader" />
                <span className="price-value">{formatPaise(service.pricePaise)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
