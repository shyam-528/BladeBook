import { describe, expect, it } from "vitest";

import { buildMoneyCsv, csvCell, csvRow, moneyCsvFilename, MONEY_CSV_HEADER } from "./money-csv";

describe("csvCell", () => {
  it("leaves plain text and numbers alone", () => {
    expect(csvCell("Haircut")).toBe("Haircut");
    expect(csvCell("")).toBe("");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(20_000)).toBe("20000");
    expect(csvCell(0)).toBe("0");
  });

  it("quotes commas, quotes and newlines", () => {
    expect(csvCell("Kumar, S")).toBe('"Kumar, S"');
    expect(csvCell('He said "hi"')).toBe('"He said ""hi"""');
    expect(csvCell("line one\nline two")).toBe('"line one\nline two"');
    expect(csvCell("line one\r\nline two")).toBe('"line one\r\nline two"');
  });

  it("quotes leading and trailing spaces so they survive", () => {
    expect(csvCell(" padded ")).toBe('" padded "');
  });

  it("prefixes spreadsheet formula starts with an apostrophe", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+SUM(A1)")).toBe("'+SUM(A1)");
    expect(csvCell("-1+1")).toBe("'-1+1");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("\tcmd")).toBe("'\tcmd");
    // Leading whitespace does not hide a formula.
    expect(csvCell("  =1+1")).toBe('"  \'=1+1"');
  });

  it("prefixes before quoting, so the prefix stays in the same cell", () => {
    expect(csvCell("=cmd,1")).toBe('"\'=cmd,1"');
    expect(csvCell('=cmd"1')).toBe('"\'=cmd""1"');
  });

  it("never prefixes a numeric amount", () => {
    expect(csvCell(-100)).toBe("-100");
  });
});

describe("csvRow", () => {
  it("joins escaped cells", () => {
    expect(csvRow(["a", "b,c", 12])).toBe('a,"b,c",12');
  });
});

describe("buildMoneyCsv", () => {
  it("writes the header, a shop-local day and CRLF rows", () => {
    const csv = buildMoneyCsv([
      {
        type: "payment",
        occurredAt: "2026-12-22T19:30:00.000Z",
        appointmentId: "appt-1",
        barber: "Barber A",
        customer: 'Kumar, "S"',
        mobileMasked: "+91 ••••• 3210",
        method: "cash",
        status: "captured",
        amountPaise: 20_000,
        providerRef: "pay_123",
        note: "full",
      },
    ]);

    const lines = csv.split("\r\n");

    expect(lines[0]).toBe(MONEY_CSV_HEADER.join(","));
    // 19:30 UTC is 01:00 IST the next day.
    expect(lines[1]).toContain("2026-12-23");
    expect(lines[1]).toContain('"Kumar, ""S"""');
    expect(lines[1]).toContain("+91 ••••• 3210");
    expect(lines[1]).toContain("20000");
    // Final newline, no trailing empty data row.
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(lines.at(-1)).toBe("");
  });

  it("escapes a formula in a customer name", () => {
    const csv = buildMoneyCsv([
      {
        type: "expense",
        occurredAt: "2026-12-22T19:30:00.000Z",
        appointmentId: null,
        barber: null,
        customer: null,
        mobileMasked: null,
        method: "rent",
        status: "recorded",
        amountPaise: 125_050,
        providerRef: null,
        note: '=HYPERLINK("http://evil")',
      },
    ]);

    expect(csv).toContain('"\'=HYPERLINK(""http://evil"")"');
  });

  it("writes a header-only file for an empty range", () => {
    expect(buildMoneyCsv([])).toBe(`${MONEY_CSV_HEADER.join(",")}\r\n`);
  });
});

describe("moneyCsvFilename", () => {
  it("names a day or a range", () => {
    expect(moneyCsvFilename("2026-12-22", "2026-12-22")).toBe("money-2026-12-22.csv");
    expect(moneyCsvFilename("2026-12-01", "2026-12-22")).toBe("money-2026-12-01_2026-12-22.csv");
  });
});
