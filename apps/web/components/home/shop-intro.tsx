"use client";

import Image from "next/image";
import Link from "next/link";
import { Moustache } from "@/components/site/shop-mark";
import { useT } from "@/lib/messages/customer";

export function ShopIntro() {
  const t = useT();
  return (
    <section className="shop-wrap introduction" aria-labelledby="introduction-title">
      <div className="intro-copy">
        <p className="shop-kicker">{t("display.welcome")}</p>
        <h2 id="introduction-title">{t("display.location")}</h2>
        <div className="beard-icon" aria-hidden="true">
          <Moustache />
          <svg viewBox="0 0 84 70" fill="currentColor">
            <path d="M3 5Q23 12 42 0Q61 12 81 5L70 39L68 30Q62 49 55 57L56 46Q48 62 42 69Q34 60 28 46L29 57Q19 44 16 30L14 39Z" />
            <path d="M29 9Q42 14 55 9Q42 23 29 9Z" fill="white" />
          </svg>
        </div>
        <p className="intro-note">{t("display.about")}</p>
        <Link href="/contact" className="classic-action">
          {t("display.visit")}
        </Link>
      </div>
      <div className="barber-collage" aria-hidden="true">
        {["detail", "profile", "brush"].map((pic) => (
          <div key={pic} className={"tile-" + pic}>
            <Image
              alt=""
              src={"/barber/" + pic + ".jpg"}
              fill
              sizes="(max-width: 700px) 55vw, 340px"
            />
          </div>
        ))}
      </div>
    </section>
  );
}

export function BookingBanner({ appointmentOnly = false }: { appointmentOnly?: boolean }) {
  const t = useT();
  return (
    <section className="visit-banner surface-dark" aria-labelledby="booking-banner">
      <Image alt="" fill src="/barber/scissors.jpg" sizes="100vw" />
      <h2 id="booking-banner">{t("display.cta")}</h2>
      {!appointmentOnly && <p>{t("home.hero.hours")}</p>}
      <div className="hero-actions">
        <Link href="/book" className="classic-action">
          {t("display.chair")}
        </Link>
        {!appointmentOnly && (
          <Link href="/my-bookings" className="queue-action">
            {t("display.manage")}
          </Link>
        )}
      </div>
    </section>
  );
}
