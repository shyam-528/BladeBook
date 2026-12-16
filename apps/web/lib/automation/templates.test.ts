import { describe, expect, it } from "vitest";
import { renderTemplate, templateVariables } from "./templates";

describe("templateVariables", () => {
  it("lists unique placeholder names in first-seen order", () => {
    expect(
      templateVariables("Hi {{ customer_name }}, {{amount}} at {{time}}. Bye {{customer_name}}."),
    ).toEqual(["customer_name", "amount", "time"]);
  });

  it("returns nothing for a body without placeholders", () => {
    expect(templateVariables("Your booking is confirmed.")).toEqual([]);
  });
});

describe("renderTemplate", () => {
  it("replaces placeholders, with or without spaces", () => {
    expect(
      renderTemplate("Hi {{customer_name}}, you paid {{ amount }} on {{appointment_time}}.", {
        customer_name: "Asha",
        amount: "₹100",
        appointment_time: "Wed 16 Dec at 4:30 PM",
      }),
    ).toEqual({
      status: "ok",
      text: "Hi Asha, you paid ₹100 on Wed 16 Dec at 4:30 PM.",
    });
  });

  it("keeps an empty string as a real value", () => {
    expect(renderTemplate("[{{note}}]", { note: "" })).toEqual({ status: "ok", text: "[]" });
  });

  it("stringifies numbers and booleans and serialises objects", () => {
    expect(
      renderTemplate("{{count}} {{ok}} {{slots}}", {
        count: 2,
        ok: true,
        slots: [{ startsAt: "2026-12-16T10:00:00.000Z" }],
      }),
    ).toEqual({
      status: "ok",
      text: '2 true [{"startsAt":"2026-12-16T10:00:00.000Z"}]',
    });
  });

  it("reports every missing value and sends nothing", () => {
    expect(
      renderTemplate("Hi {{customer_name}}, {{amount}} for {{payment_id}}", {
        customer_name: "Asha",
        payment_id: null,
      }),
    ).toEqual({ status: "error", missing: ["amount", "payment_id"] });
  });
});
