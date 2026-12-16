/**
 * Verified shop facts (docs/SHOP.md).
 *
 * Single source of truth for the storefront chrome: the header, footer,
 * policy pages, mobile bottom bar and structured data read these values
 * instead of hard-coding copies (docs/UX-JOURNEYS.md §1.5). Unknown facts
 * stay absent - never invent them.
 */

/** The phone and WhatsApp line in E.164 (docs/SHOP.md). */
const phoneE164 = "+919538329732";

/**
 * The known address line, split for structured data. The map pin, postal
 * code and state are not verified yet, so they stay absent.
 */
const addressParts = {
  street: "CNR School opposite",
  locality: "Walajapet",
  region: "Ranipet",
} as const;

/** The full address, built once so display text and the Maps link cannot drift. */
const address = `${addressParts.street}, ${addressParts.locality}, ${addressParts.region}`;

/** Weekly off (docs/SHOP.md). */
const closedDay = "Tuesday";

/** Full English weekday names, Sunday-first to match the 0-6 weekday numbers. */
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** 0-6 weekday number of the weekly off, or null when the fact is unknown. */
const closedWeekday = (() => {
  const index = WEEKDAY_NAMES.findIndex(
    (name) => name.toLowerCase() === closedDay.trim().toLowerCase(),
  );

  return index === -1 ? null : index;
})();

/**
 * Every open weekday as full names, Monday-first with runs compressed:
 * closed Tuesday -> "Monday, Wednesday to Sunday". Derived from the weekly
 * off so the hours table cannot drift from the closed-day fact.
 */
function openWeekdaysLabel(closed: string): string {
  const closedWeekday = WEEKDAY_NAMES.findIndex(
    (name) => name.toLowerCase() === closed.trim().toLowerCase(),
  );
  // Monday-first positions of the open days: Monday = 0 ... Sunday = 6.
  const positions = WEEKDAY_NAMES.map((_, weekday) => weekday)
    .filter((weekday) => weekday !== closedWeekday)
    .map((weekday) => (weekday + 6) % 7)
    .sort((a, b) => a - b);
  const runs: { start: number; end: number }[] = [];

  for (const position of positions) {
    const previous = runs[runs.length - 1];

    if (previous && position === previous.end + 1) {
      previous.end = position;
    } else {
      runs.push({ start: position, end: position });
    }
  }

  // Position 0 is Monday (weekday 1); position 6 is Sunday (weekday 0).
  const nameAt = (position: number) => WEEKDAY_NAMES[(position + 1) % 7];

  return runs
    .map((run) =>
      run.start === run.end ? nameAt(run.start) : `${nameAt(run.start)} to ${nameAt(run.end)}`,
    )
    .join(", ");
}

/** The Maps search query: the address, URI-encoded with + between words. */
const directionsQuery = encodeURIComponent(address).replace(/%20/g, "+");

export const shop = {
  name: "HoneyGlow",
  address,
  addressParts,
  /** Display format: "+91 95383 29732" (docs/UX-JOURNEYS.md §8.3). */
  phoneDisplay: "+91 95383 29732",
  phoneE164,
  /** The same number in E.164 for the tel: link. */
  phoneHref: `tel:${phoneE164}`,
  /** WhatsApp Business number, same line as the phone (docs/SHOP.md). */
  whatsappHref: `https://wa.me/${phoneE164.replace("+", "")}`,
  /**
   * Address search on Google Maps. The owner has not verified a map pin yet
   * (docs/UX-JOURNEYS.md §9 Q4), so this searches the known address instead
   * of pretending to point at the door.
   */
  directionsHref: `https://www.google.com/maps/search/?api=1&query=${directionsQuery}`,
  /** Opening hours, shown in Asia/Kolkata. */
  hours: "7:00 AM to 8:00 PM",
  /** Machine-readable opening hours for structured data (docs/SHOP.md). */
  opensAt: "07:00",
  closesAt: "20:00",
  /** Weekly off. */
  closedDay,
  /** 0-6 weekday number of the weekly off (2 = Tuesday), or null if unknown. */
  closedWeekday,
  /** Full weekday names for the hours table, derived from closedDay. */
  openWeekdays: openWeekdaysLabel(closedDay),
  /**
   * How customers pay (docs/SHOP.md). Online payment exists for bookings that
   * need a deposit or prepayment; everyone else pays at the shop.
   */
  payment: "Pay at shop",
} as const;
