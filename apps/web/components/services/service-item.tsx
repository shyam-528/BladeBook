"use client";
import type { ServiceSummary } from "@/lib/data/catalogue";
import Link from "next/link";
import { useT, useCatalogueLabel } from "@/lib/messages/customer";
import { formatPaise } from "@/lib/money";

const icons: Record<string, string> = {
  "smooth-shave":
    "M20 29 15 8Q27 3 39 8L34 29ZM18 20H36M22 10 24 19M31 10 30 19M20 29H34V33H20ZM22 33C26 40 13 48 27 48S28 40 32 33",
  "face-mask":
    "M22 20V9A5 5 0 0 1 32 9V20H39Q44 20 44 25V29H10V25Q10 20 15 20ZM9 32H45V48H9ZM14 34V48M19 34V48M24 34V48M30 34V48M35 34V48M40 34V48M11 25H43M27 9V11",
  "head-massage":
    "M16 29V20A11 11 0 0 1 38 20V29Q27 49 16 29ZM10 44V37L5 26V15Q8 12 10 17L12 24M17 47V39L10 26Q9 22 13 24L20 33M44 44V37L49 26V15Q46 12 44 17L42 24M37 47V39L44 26Q45 22 41 24L34 33M22 25Q24 27 25 25M29 25Q31 27 32 25M25 31Q27 33 29 31M18 18Q25 18 28 12Q30 16 36 17",
  "hair-colour":
    "M5 27H41Q40 42 23 42T5 27ZM16 41V45H30V41M6 31H40M30 27L47 20Q51 18 49 26L41 31M9 14 12 10 24 17H46V20H23ZM10 11 7 6M14 12 11 5M17 14 15 7M21 16 19 9M10 20H22",
  "hair-straightening":
    "M20 46V11Q20 5 26 5H37V8H25V27H37V30H26V46Q26 51 23 51T20 46ZM25 12H36M25 16H36M25 20H36M25 24H36M14 10V34M9 18V41",
  "bright-facial":
    "M11 29A13 13 0 1 0 37 29A13 13 0 1 0 11 29M16 41V45H32V41M20 16V11H28V16M23 11V7H34Q41 7 44 14M46 12Q37 12 40 21Q46 29 50 19Q51 14 46 12M9 6 14 8M6 11H13M8 16 14 14M24 23Q14 35 24 35Q34 35 24 23Z",
  "hair-spa":
    "M27 43Q7 43 4 23Q22 23 27 43ZM27 43Q47 43 50 23Q32 23 27 43ZM17 26Q19 16 27 10Q35 16 37 26M27 43V23M10 15V9M7 12H13M43 16V6M38 11H48M14 47H40",
  "de-tan":
    "M8 27A19 19 0 0 1 46 27M27 4V8M10 9 14 13M44 9 40 13M17 27A10 10 0 0 1 37 27M6 27H48V33H6ZM9 33H45L43 46Q27 50 11 46ZM21 40H33M27 37V43",
  threading:
    "M7 10 47 33V10L7 33ZM9 40Q22 29 43 39Q31 36 21 41Q13 45 9 40ZM18 15 35 26M35 15 18 26",
  "hair-wash":
    "M7 43V14Q7 5 16 5Q25 5 25 14M13 25A12 11 0 0 1 37 25ZM11 25H39V28H11ZM16 32V36M22 32V37M28 32V37M34 32V36M13 40V43M20 41V45M28 41V45M37 40V43M44 26Q33 40 44 40Q54 40 44 26Z",
  "beard-trim":
    "M37 9H6v8c0 2 2 3 4 3h17l7-6 3 1M6 14h18M38 7C36 7 36 11 33 16L14 43Q11 49 18 49C29 42 36 28 41 13L48 10Q51 7 46 6ZM38 10v2",
  haircut:
    "M19 40 47 6 21 34M34 37 7 6 31 39M18 42A5 5 0 1 0 8 42A5 5 0 1 0 18 42M46 42A5 5 0 1 0 36 42A5 5 0 1 0 46 42M18 40 23 42M36 40 31 42M27 30V31",
};

export function ServiceIcon({
  slug,
  className = "groom-icon",
}: {
  slug: string;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 54 54"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={Object.hasOwn(icons, slug) ? icons[slug] : icons.haircut} />
    </svg>
  );
}

export function ServiceItem({ service }: { service: ServiceSummary }) {
  const t = useT();
  const label = useCatalogueLabel();
  const name = label(service.name);
  return (
    <li className="menu-card salon-card">
      <ServiceIcon slug={service.slug} />
      <h3>{name}</h3>
      <Link
        className="menu-book"
        aria-label={t("services.bookService", { service: name })}
        href={"/book?service=" + encodeURIComponent(service.slug)}
      />
      <span className="price-value">{formatPaise(service.pricePaise)}</span>
    </li>
  );
}
