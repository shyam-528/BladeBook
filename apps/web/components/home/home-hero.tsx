"use client";

import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useT } from "@/lib/messages/customer";

const slides = [
  { picture: "cut", title: "home.hero.title" },
  { picture: "beard", title: "display.beard" },
  { picture: "finish", title: "display.finish" },
] as const;

export function HomeHero() {
  const t = useT();
  const [current, show] = useState(0);
  // Only download additional photography when a visitor approaches the controls.
  const [ready, loadSlides] = useState(false);
  const prepare = () => loadSlides(true);
  const start = useRef<{ x: number; y: number } | null>(null);
  function move(by: number) {
    prepare();
    show((index) => (index + by + slides.length) % slides.length);
  }
  return (
    <section
      className="shop-hero surface-dark"
      aria-labelledby="home-hero-heading"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") move(-1);
        if (event.key === "ArrowRight") move(1);
      }}
      onTouchStart={(event) => {
        prepare();
        const point = event.touches[0];
        start.current =
          point && event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
      }}
      onTouchEnd={(event) => {
        const point = event.changedTouches[0],
          origin = start.current;
        start.current = null;
        if (!point || !origin) return;
        const dx = point.clientX - origin.x;
        if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(point.clientY - origin.y) * 1.5)
          move(dx < 0 ? 1 : -1);
      }}
    >
      {slides.map(
        ({ picture }, index) =>
          (index === 0 || ready || current === index) && (
            <div
              key={picture}
              aria-hidden="true"
              data-active={current === index}
              className={"hero-image shot-" + picture}
            >
              <Image
                src={"/barber/" + picture + ".jpg"}
                alt=""
                fill
                sizes="(max-width: 700px) 100vw, 120vw"
                loading={index === 0 ? "eager" : "lazy"}
                fetchPriority={index === 0 ? "high" : "low"}
              />
            </div>
          ),
      )}
      <div className="shop-wrap hero-body">
        <div className="hero-copy">
          <p className="shop-kicker">{t("home.hero.eyebrow")}</p>
          <h1 aria-live="polite" id="home-hero-heading" className="salon-title">
            <span key={current}>{t(slides[current]?.title ?? "home.hero.title")}</span>
          </h1>
          <div className="hero-description">
            <p>{t("home.hero.intro")}</p>
            <p>{t("home.hero.hours")}</p>
          </div>
          <div className="hero-actions">
            <Link className="classic-action" href="/book">
              {t("home.hero.bookCta")}
            </Link>
            <Link className="queue-action" href="/queue">
              {t("home.hero.queueCta")}
            </Link>
          </div>
        </div>
      </div>
      <button
        onPointerEnter={prepare}
        onFocus={prepare}
        className="hero-arrow prev"
        type="button"
        aria-label={t("display.previous")}
        onClick={() => move(-1)}
      >
        <ChevronLeft aria-hidden="true" />
      </button>
      <button
        onPointerEnter={prepare}
        onFocus={prepare}
        className="hero-arrow next"
        type="button"
        aria-label={t("display.next")}
        onClick={() => move(1)}
      >
        <ChevronRight aria-hidden="true" />
      </button>
      <div className="hero-pages" onPointerEnter={prepare} onFocus={prepare}>
        {slides.map(({ picture }, i) => (
          <button
            key={picture}
            type="button"
            aria-label={t("display.slide", { number: i + 1 })}
            aria-pressed={i === current}
            onClick={() => show(i)}
          />
        ))}
      </div>
    </section>
  );
}
