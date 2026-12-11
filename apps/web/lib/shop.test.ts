import { describe, expect, it } from "vitest";

import { shop } from "./shop";

describe("shop facts", () => {
  it("builds the display address from the structured address parts", () => {
    expect(shop.address).toBe(
      `${shop.addressParts.street}, ${shop.addressParts.locality}, ${shop.addressParts.region}`,
    );
    expect(shop.address).toBe("CNR School opposite, Walajapet, Ranipet");
  });

  it("encodes the Maps search link from the same address", () => {
    expect(shop.directionsHref).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(shop.address).replace(
        /%20/g,
        "+",
      )}`,
    );
    expect(shop.directionsHref).toBe(
      "https://www.google.com/maps/search/?api=1&query=CNR+School+opposite%2C+Walajapet%2C+Ranipet",
    );
  });

  it("lists the open weekdays from the weekly off", () => {
    expect(shop.openWeekdays).toBe("Monday, Wednesday to Sunday");
    expect(shop.openWeekdays).not.toContain(shop.closedDay);
  });
});
