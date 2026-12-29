"use client";

import Image from "next/image";
import { ChevronLeft, ChevronRight, Maximize2 } from "lucide-react";
import { useRef, useState, useLayoutEffect, type KeyboardEvent, type PointerEvent } from "react";
import { useT } from "@/lib/messages/customer";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Ornament } from "@/components/site/shop-mark";

const photos = ["chair", "detail", "beard", "profile", "cut", "brush", "finish"] as const;
const last = photos.length - 1;

export function StyleGallery() {
  const t = useT();
  const [active, select] = useState(3);
  const [zoom, expand] = useState(false);
  const [offset, drag] = useState(0);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const chosen = photos[active] ?? photos[0];
  useLayoutEffect(() => {
    if (stage.current?.contains(document.activeElement)) {
      stage.current
        .querySelector<HTMLButtonElement>("[data-current=true]")
        ?.focus({ preventScroll: true });
    }
  }, [active]);
  const name = t(`gallery.samples.${chosen}.name`);
  const alt = t(`gallery.samples.${chosen}.alt`);

  function move(index: number) {
    select(Math.max(0, Math.min(index, last)));
  }
  function onKeys(e: KeyboardEvent) {
    switch (e.key) {
      case "ArrowLeft":
        move(active - 1);
        break;
      case "ArrowRight":
        move(active + 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(last);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    swiped.current = false;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    (e.target as Element).setPointerCapture(e.pointerId);
  }
  function slide(e: PointerEvent<HTMLDivElement>) {
    if (start.current?.id !== e.pointerId) return;
    const dx = e.clientX - start.current.x;
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - start.current.y))
      swiped.current = true;
    if (swiped.current) drag(Math.max(-120, Math.min(120, dx * 0.65)));
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    if (start.current?.id !== e.pointerId) return;
    const dx = e.clientX - start.current.x;
    if (
      e.type === "pointerup" &&
      Math.abs(dx) > 38 &&
      Math.abs(dx) > Math.abs(e.clientY - start.current.y)
    ) {
      swiped.current = true;
      move(active - Math.sign(dx));
    }
    start.current = null;
    drag(0);
  }

  const arrows = (modal = false) => (
    <div className={modal ? "photo-controls expanded-controls" : "photo-controls"}>
      <button
        type="button"
        aria-label={t("gallery.samples.prev")}
        disabled={!active}
        onClick={() => move(active - 1)}
      >
        <ChevronLeft aria-hidden="true" />
      </button>
      {modal ? (
        <span>{t("gallery.samples.position", { current: active + 1, total: photos.length })}</span>
      ) : (
        <div className="photo-progress">
          {photos.map((slug, i) => (
            <button
              key={slug}
              type="button"
              aria-label={t("gallery.samples.show", { name: t(`gallery.samples.${slug}.name`) })}
              aria-pressed={i === active}
              onClick={() => move(i)}
            />
          ))}
        </div>
      )}
      <button
        type="button"
        aria-label={t("gallery.samples.next")}
        disabled={active === last}
        onClick={() => move(active + 1)}
      >
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  );
  return (
    <section
      className="style-showcase surface-dark"
      aria-labelledby="gallery-title"
      onKeyDown={onKeys}
    >
      <header>
        <p className="shop-kicker">{t("gallery.samples.title")}</p>
        <h1 id="gallery-title">{t("gallery.page.title")}</h1>
        <Ornament />
        <p className="sr-only">{t("gallery.page.intro")}</p>
      </header>
      <div
        ref={stage}
        className="photo-stage"
        data-dragging={!!offset}
        onPointerDown={begin}
        onPointerMove={slide}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        {photos.map((slug, i) => {
          const distance = i - active;
          const side = Math.sign(distance);
          const title = t(`gallery.samples.${slug}.name`);
          const current = distance === 0;
          return (
            <button
              type="button"
              key={slug}
              className="style-photo"
              tabIndex={current ? 0 : -1}
              aria-label={t(current ? "gallery.samples.open" : "gallery.samples.show", {
                name: title,
              })}
              data-current={current}
              style={{
                zIndex: photos.length - Math.abs(distance),
                transform: `translateX(calc(${distance * 88 + side * 12 - 50}% + ${offset}px)) perspective(var(--depth)) rotateY(${-side * 59 + offset * 0.09}deg) scale(${current ? 1 : 0.88})`,
              }}
              onClick={(e) => {
                if (swiped.current && e.detail > 0) {
                  swiped.current = false;
                  return;
                }
                if (current) expand(true);
                else select(i);
              }}
            >
              <Image
                fill
                draggable={false}
                sizes="(max-width: 640px) 66vw, 320px"
                loading={current ? "eager" : "lazy"}
                src={"/barber/" + slug + ".jpg"}
                alt={t(`gallery.samples.${slug}.alt`)}
              />
              <span>
                {title}
                <Maximize2 size={16} aria-hidden="true" />
              </span>
            </button>
          );
        })}
      </div>
      <span role="status" className="sr-only">
        {name} · {t("gallery.samples.position", { current: active + 1, total: photos.length })}
      </span>
      {arrows()}
      <p className="sample-credit">{t("gallery.samples.note")}</p>
      <Dialog open={zoom} onOpenChange={expand}>
        <DialogContent
          className="max-w-4xl"
          onKeyDown={onKeys}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            stage.current
              ?.querySelector<HTMLButtonElement>(".style-photo[data-current=true]")
              ?.focus({ preventScroll: true });
          }}
        >
          <DialogTitle className="pr-10">{name}</DialogTitle>
          <DialogDescription className="sr-only">{t("gallery.samples.note")}</DialogDescription>
          <div className="relative h-[min(60dvh,620px)]">
            <Image
              fill
              sizes="(max-width: 960px) 95vw, 900px"
              className="object-contain"
              src={"/barber/" + chosen + ".jpg"}
              alt={alt}
            />
          </div>
          {arrows(true)}
        </DialogContent>
      </Dialog>
    </section>
  );
}
