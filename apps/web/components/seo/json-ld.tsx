import { serializeJsonLd } from "@/lib/structured-data";

export interface JsonLdProps {
  /** Any JSON-serializable structured-data payload. */
  data: unknown;
}

/**
 * Renders a JSON-LD block as a plain script tag (no dependency needed).
 * The payload is serialized with "<" escaped, so it cannot close the script
 * element early.
 */
export function JsonLd({ data }: JsonLdProps) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
