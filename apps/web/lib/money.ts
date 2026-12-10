/**
 * Money formatting. The database stores integer paise; the UI shows rupees
 * with Indian digit grouping (docs/UX-JOURNEYS.md §8.3). This only formats a
 * value that the server already decided - it never computes a price
 * (docs/SPEC.md §2 rule 2).
 */

const rupeesWhole = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const rupeesWithPaise = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Formats integer paise as rupees, e.g. 20000 -> "₹200", 12345 -> "₹123.45". */
export function formatPaise(paise: number): string {
  if (!Number.isFinite(paise)) {
    return "";
  }

  const rupees = paise / 100;

  return paise % 100 === 0 ? rupeesWhole.format(rupees) : rupeesWithPaise.format(rupees);
}
