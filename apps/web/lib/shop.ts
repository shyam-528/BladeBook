/**
 * Verified shop facts (docs/SHOP.md).
 *
 * Single source of truth for the storefront chrome: the header, footer,
 * policy pages and mobile bottom bar read these values instead of
 * hard-coding copies (docs/UX-JOURNEYS.md §1.5). Unknown facts stay absent -
 * never invent them.
 */
export const shop = {
  name: "HoneyGlow",
  address: "CNR School opposite, Walajapet, Ranipet",
  /** Display format: "+91 95383 29732" (docs/UX-JOURNEYS.md §8.3). */
  phoneDisplay: "+91 95383 29732",
  /** The same number in E.164 for the tel: link. */
  phoneHref: "tel:+919538329732",
  /** WhatsApp Business number, same line as the phone (docs/SHOP.md). */
  whatsappHref: "https://wa.me/919538329732",
  /**
   * Address search on Google Maps. The owner has not verified a map pin yet
   * (docs/UX-JOURNEYS.md §9 Q4), so this searches the known address instead
   * of pretending to point at the door.
   */
  directionsHref:
    "https://www.google.com/maps/search/?api=1&query=CNR+School+opposite%2C+Walajapet%2C+Ranipet",
  /** Opening hours, shown in Asia/Kolkata. */
  hours: "7:00 AM to 8:00 PM",
  /** Weekly off. */
  closedDay: "Tuesday",
} as const;
