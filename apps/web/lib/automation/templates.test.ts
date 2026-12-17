import { describe, expect, it } from "vitest";
import {
  orderedTemplateValues,
  renderTemplate,
  templateDefinitionIssues,
  templateVariables,
} from "./templates";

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

describe("orderedTemplateValues", () => {
  it("returns values in the provider template's order", () => {
    expect(
      orderedTemplateValues(["customer_name", "amount", "time"], {
        time: "4:30 PM",
        amount: 100,
        customer_name: "Asha",
      }),
    ).toEqual({ status: "ok", values: ["Asha", "100", "4:30 PM"] });
  });

  it("is all-or-nothing: every missing name, no values", () => {
    expect(
      orderedTemplateValues(["a", "b", "c"], { a: "one", c: null }),
    ).toEqual({ status: "error", missing: ["b", "c"] });
  });

  it("returns no values for an empty order", () => {
    expect(orderedTemplateValues([], { a: 1 })).toEqual({ status: "ok", values: [] });
  });
});

describe("templateDefinitionIssues", () => {
  it("is clean when the body and declared order agree", () => {
    expect(templateDefinitionIssues("Hi {{name}}, {{amount}}", ["name", "amount"])).toEqual({
      undeclared: [],
      unused: [],
    });
  });

  it("reports placeholders the provider template does not declare", () => {
    expect(templateDefinitionIssues("Hi {{name}}, {{amount}}", ["name"])).toEqual({
      undeclared: ["amount"],
      unused: [],
    });
  });

  it("reports declared parameters the body never uses", () => {
    expect(templateDefinitionIssues("Hi {{name}}", ["name", "amount"])).toEqual({
      undeclared: [],
      unused: ["amount"],
    });
  });
});
