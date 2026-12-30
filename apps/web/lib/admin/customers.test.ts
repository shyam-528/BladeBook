import { describe, expect, it } from "vitest";

import {
  canBrowseCustomers,
  canEditCustomerNotes,
  canRevealCustomerMobile,
  cleanCustomerQuery,
  consentFlags,
  customerListHref,
  customerPageInfo,
  CUSTOMERS_PAGE_SIZE,
  maskCustomerMobile,
  MAX_CUSTOMER_SEARCH_LENGTH,
  mobileDigits,
  parseCustomerPage,
  planCustomerSearch,
  toSearchTerm,
} from "./customers";

describe("customers role matrix", () => {
  it("lets the owner and receptionist browse and reveal, but not the barber", () => {
    expect(canBrowseCustomers("owner")).toBe(true);
    expect(canBrowseCustomers("receptionist")).toBe(true);
    // SPEC §10: a barber has their own schedule and status, not the customer book.
    expect(canBrowseCustomers("barber")).toBe(false);

    expect(canRevealCustomerMobile("owner")).toBe(true);
    expect(canRevealCustomerMobile("receptionist")).toBe(true);
    expect(canRevealCustomerMobile("barber")).toBe(false);
  });

  it("lets only the owner edit style notes", () => {
    expect(canEditCustomerNotes("owner")).toBe(true);
    expect(canEditCustomerNotes("receptionist")).toBe(false);
    expect(canEditCustomerNotes("barber")).toBe(false);
  });
});

describe("customer search mapping", () => {
  it("searches for an exact ID even when contacts share a phone", () => {
    expect(planCustomerSearch("@Alex_2")).toMatchObject({ filter: "login_id.eq.alex_2" });
  });
  it("trims and caps the typed query", () => {
    expect(cleanCustomerQuery("  Priya  ")).toBe("Priya");
    expect(cleanCustomerQuery(undefined)).toBe("");
    expect(cleanCustomerQuery("x".repeat(500))).toHaveLength(MAX_CUSTOMER_SEARCH_LENGTH);
  });

  it("treats an empty query as everyone", () => {
    expect(planCustomerSearch("")).toEqual({ kind: "all", query: "" });
    expect(planCustomerSearch(null)).toEqual({ kind: "all", query: "" });
  });

  it("searches the name for text", () => {
    expect(planCustomerSearch("john doe")).toEqual({
      kind: "filter",
      query: "john doe",
      filter: "full_name.ilike.%john doe%",
    });
  });

  it("adds a mobile match once there are enough digits", () => {
    expect(planCustomerSearch("98765 43210")).toEqual({
      kind: "filter",
      query: "98765 43210",
      filter: "full_name.ilike.%98765 43210%,mobile.ilike.%9876543210%",
    });

    // +91 and the national form both reduce to the same digits.
    const international = planCustomerSearch("+91 98765 43210");
    expect(international.kind === "filter" ? international.filter : "").toContain(
      "mobile.ilike.%919876543210%",
    );
    expect(mobileDigits("+91 98765 43210")).toBe("919876543210");
  });

  it("does not run a mobile match on one or two digits", () => {
    expect(planCustomerSearch("42")).toEqual({
      kind: "filter",
      query: "42",
      filter: "full_name.ilike.%42%",
    });
  });

  it("keeps a Tamil name", () => {
    expect(planCustomerSearch("முருகன்")).toEqual({
      kind: "filter",
      query: "முருகன்",
      filter: "full_name.ilike.%முருகன்%",
    });
  });

  it("cannot inject an extra PostgREST filter", () => {
    const plan = planCustomerSearch("a,b)or(mobile.eq.1");
    const filter = plan.kind === "filter" ? plan.filter : "";

    // No comma or bracket from the input survives into the filter.
    expect(filter).toBe("full_name.ilike.%a b or mobile.eq.1%");
    expect(filter.split(",")).toHaveLength(1);
  });

  it("matches nothing when the query has nothing searchable", () => {
    expect(planCustomerSearch("%%%")).toEqual({ kind: "none", query: "%%%" });
  });

  it("strips LIKE wildcards and PostgREST punctuation from the term", () => {
    expect(toSearchTerm("  a_b%c\\d  ")).toBe("a b c d");
  });
});

describe("customer pagination", () => {
  it("parses a page defensively", () => {
    expect(parseCustomerPage("2")).toBe(2);
    expect(parseCustomerPage(["3", "4"])).toBe(3);
    expect(parseCustomerPage(undefined)).toBe(1);
    expect(parseCustomerPage("0")).toBe(1);
    expect(parseCustomerPage("-1")).toBe(1);
    expect(parseCustomerPage("abc")).toBe(1);
    expect(parseCustomerPage("10001")).toBe(1);
  });

  it("describes the page window", () => {
    const info = customerPageInfo(45, 2);

    expect(info).toMatchObject({
      page: 2,
      pageSize: CUSTOMERS_PAGE_SIZE,
      total: 45,
      pageCount: 3,
      from: 21,
      to: 40,
      hasPrevious: true,
      hasNext: true,
    });
  });

  it("handles an empty list and a page past the end", () => {
    expect(customerPageInfo(0, 1)).toMatchObject({ from: 0, to: 0, pageCount: 1, hasNext: false });
    expect(customerPageInfo(5, 9)).toMatchObject({
      from: 0,
      to: 5,
      hasPrevious: true,
      hasNext: false,
    });
  });

  it("keeps the query in page links and drops page=1", () => {
    expect(customerListHref("", 1)).toBe("/admin/customers");
    expect(customerListHref("priya", 1)).toBe("/admin/customers?q=priya");
    expect(customerListHref("priya", 3)).toBe("/admin/customers?q=priya&page=3");
    expect(customerListHref("a b", 2)).toBe("/admin/customers?q=a+b&page=2");
  });
});

describe("customer display", () => {
  it("masks a mobile down to the last four digits", () => {
    expect(maskCustomerMobile("+919876543210")).toBe("+91 ••••• 3210");
    expect(maskCustomerMobile("")).toBe("•••••");
  });

  it("maps consent rows to the two chips, missing means off", () => {
    expect(consentFlags([])).toEqual({ booking: false, marketing: false });
    expect(
      consentFlags([
        { type: "booking_messages", granted: true },
        { type: "marketing_messages", granted: false },
      ]),
    ).toEqual({ booking: true, marketing: false });
  });
});
