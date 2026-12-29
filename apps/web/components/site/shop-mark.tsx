import { shop } from "@/lib/shop";
import { useLanguage, useT } from "@/lib/messages/customer";

export function ShopMark() {
  const t = useT();
  const lang = useLanguage();
  return (
    <>
      <svg
        viewBox="0 0 64 64"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <g transform="rotate(-44 32 32)">
          <path d="M26 4h10v55c0 4-6 4-6 0V37h-4z" fill="currentColor" strokeLinejoin="round" />
          <path d="M25 5h-5m5 4h-5m5 4h-5m5 4h-5m5 4h-5m5 4h-5m5 4h-5m5 4h-5m5 4h-5" />
        </g>
        <g transform="rotate(43 32 32)" strokeWidth="2.4">
          <circle cx="22" cy="52" r="7" />
          <circle cx="43" cy="52" r="7" />
          <path d="M27 47C34 39 37 14 38 3C32 13 33 29 26 41L24 45M38 47C30 37 28 16 26 3C32 11 32 30 38 41L41 45M20 59q-2 3-5 2" />
          <circle cx="32" cy="30" r="2.4" fill="#252429" />
        </g>
      </svg>
      <span lang="en">
        {shop.name} <small lang={lang}>{t("display.brand")}</small>
      </span>
    </>
  );
}

export function Moustache() {
  return (
    <svg viewBox="0 0 102 29" aria-hidden="true" fill="currentColor">
      <path d="M51 10C44-2 30 0 23 11C17 20 9 23 1 15C6 31 37 33 51 20C65 33 96 31 101 15C93 23 85 20 79 11C72 0 58-2 51 10Z" />
    </svg>
  );
}
export function Ornament() {
  return (
    <span className="ornament" aria-hidden="true">
      <Moustache />
    </span>
  );
}
