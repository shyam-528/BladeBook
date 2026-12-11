import { describe, expect, it } from "vitest";

import { shop } from "@/lib/shop";
import { buildHairSalonJsonLd, serializeJsonLd } from "./structured-data";

describe("HairSalon structured data", () => {
  const data = buildHairSalonJsonLd();

  it("identifies the shop as a HairSalon with the verified name, address and phone", () => {
    expect(data["@context"]).toBe("https://schema.org");
    expect(data["@type"]).toBe("HairSalon");
    expect(data.name).toBe(shop.name);
    expect(data.telephone).toBe("+919538329732");
    expect(data.address).toEqual({
      "@type": "PostalAddress",
      streetAddress: "CNR School opposite",
      addressLocality: "Walajapet",
      addressRegion: "Ranipet",
      addressCountry: "IN",
    });
  });

  it("publishes 7am-8pm opening hours for every day except Tuesday", () => {
    const days = data.openingHoursSpecification.map((spec) => spec.dayOfWeek);

    expect(days).toHaveLength(6);
    expect(days).not.toContain("https://schema.org/Tuesday");
    expect(days).toContain("https://schema.org/Monday");
    expect(days).toContain("https://schema.org/Wednesday");
    expect(days).toContain("https://schema.org/Sunday");

    for (const spec of data.openingHoursSpecification) {
      expect(spec["@type"]).toBe("OpeningHoursSpecification");
      expect(spec.opens).toBe("07:00");
      expect(spec.closes).toBe("20:00");
    }
  });

  it("never invents ratings, reviews, prices, images or coordinates", () => {
    const keys = Object.keys(data);

    for (const forbidden of [
      "aggregateRating",
      "review",
      "priceRange",
      "image",
      "logo",
      "geo",
      "hasMap",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it("escapes < so the JSON cannot close the script element", () => {
    const payload = { name: "</script><script>alert(1)</script>" };
    const json = serializeJsonLd(payload);

    expect(json).not.toContain("</script>");
    expect(json).toContain("\\u003c");
    expect(JSON.parse(json)).toEqual(payload);
  });
});
