import { shop } from "@/lib/shop";

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

type Weekday = (typeof WEEKDAYS)[number];

/** schema.org DayOfWeek URL, e.g. https://schema.org/Monday. */
type DayOfWeekUrl = `https://schema.org/${Weekday}`;

export interface OpeningHoursSpecification {
  "@type": "OpeningHoursSpecification";
  dayOfWeek: DayOfWeekUrl;
  opens: string;
  closes: string;
}

export interface HairSalonJsonLd {
  "@context": "https://schema.org";
  "@type": "HairSalon";
  name: string;
  address: {
    "@type": "PostalAddress";
    streetAddress: string;
    addressLocality: string;
    addressRegion: string;
    addressCountry: "IN";
  };
  telephone: string;
  openingHoursSpecification: OpeningHoursSpecification[];
}

/**
 * HairSalon structured data for the home page (docs/SPEC.md §9 local SEO).
 *
 * Only verified facts from docs/SHOP.md are included: name, address, phone
 * and opening hours. There is deliberately no aggregateRating, review,
 * priceRange, image or geo data, because none of those are known yet and
 * inventing them would break SPEC §2 rule 3.
 *
 * Tuesday is the weekly off, so it is simply absent from
 * openingHoursSpecification - that is how schema.org expresses a closed day.
 * addressCountry is IN: the project is explicitly in India (docs/SPEC.md §2
 * DPDP Act, §5 Asia/Kolkata, §9 ₹ prices).
 */
export function buildHairSalonJsonLd(): HairSalonJsonLd {
  const openDays = WEEKDAYS.filter((day) => day !== shop.closedDay);

  return {
    "@context": "https://schema.org",
    "@type": "HairSalon",
    name: shop.name,
    address: {
      "@type": "PostalAddress",
      streetAddress: shop.addressParts.street,
      addressLocality: shop.addressParts.locality,
      addressRegion: shop.addressParts.region,
      addressCountry: "IN",
    },
    telephone: shop.phoneE164,
    openingHoursSpecification: openDays.map((day) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: `https://schema.org/${day}`,
      opens: shop.opensAt,
      closes: shop.closesAt,
    })),
  };
}

/**
 * Serializes JSON-LD for a <script> element, escaping "<" so a value can
 * never close the script tag early.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
