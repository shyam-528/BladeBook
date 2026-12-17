import { describe, expect, it } from "vitest";
import {
  buildCalendarEvent,
  calendarFileName,
  escapeIcsText,
  foldIcsLine,
  icsTimestamp,
} from "./calendar";

const NOW = new Date("2026-12-17T10:00:00.000Z");

const EVENT = {
  uid: "appointment-1@bladebook",
  startsAt: "2026-12-18T04:30:00.000Z",
  durationMinutes: 30,
  summary: "Haircut at HoneyGlow",
  description: "Booking reference: appointment-1",
  location: "HoneyGlow, Walajapet",
  now: NOW,
};

describe("icsTimestamp", () => {
  it("formats UTC basic-format timestamps", () => {
    expect(icsTimestamp(NOW)).toBe("20261217T100000Z");
  });

  it("returns null for an invalid date", () => {
    expect(icsTimestamp(new Date("nope"))).toBeNull();
  });
});

describe("escapeIcsText", () => {
  it("escapes the RFC 5545 special characters", () => {
    expect(escapeIcsText("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
  });
});

describe("foldIcsLine", () => {
  it("keeps short lines unchanged", () => {
    expect(foldIcsLine("SUMMARY:Hi")).toBe("SUMMARY:Hi");
  });

  it("folds long lines with a leading space and never exceeds 75 octets", () => {
    const line = `DESCRIPTION:${"a".repeat(200)}`;
    const folded = foldIcsLine(line);
    const lines = folded.split("\r\n");

    expect(lines.length).toBeGreaterThan(1);
    expect(lines[1]?.startsWith(" ")).toBe(true);

    for (const part of lines) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    }

    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });

  it("does not split a multi-byte character", () => {
    const folded = foldIcsLine(`X:${"க".repeat(60)}`);
    const rejoined = folded.replace(/\r\n /g, "");

    expect(rejoined).toBe(`X:${"க".repeat(60)}`);
  });
});

describe("buildCalendarEvent", () => {
  it("writes one published VEVENT with UTC start and end", () => {
    const ics = buildCalendarEvent(EVENT);

    expect(ics).not.toBeNull();

    const text = ics ?? "";

    expect(text.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(text.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(text).toContain("BEGIN:VEVENT\r\n");
    expect(text).toContain("DTSTAMP:20261217T100000Z\r\n");
    expect(text).toContain("DTSTART:20261218T043000Z\r\n");
    expect(text).toContain("DTEND:20261218T050000Z\r\n");
    expect(text).toContain("UID:appointment-1@bladebook\r\n");
    expect(text).toContain("SUMMARY:Haircut at HoneyGlow\r\n");
    expect(text).toContain("STATUS:CONFIRMED\r\n");
  });

  it("returns null when the start is invalid", () => {
    expect(buildCalendarEvent({ ...EVENT, startsAt: "not a date" })).toBeNull();
  });

  it("uses at least one minute for a zero duration", () => {
    const text = buildCalendarEvent({ ...EVENT, durationMinutes: 0 }) ?? "";

    expect(text).toContain("DTEND:20261218T043100Z\r\n");
  });
});

describe("calendarFileName", () => {
  it("builds a safe .ics name", () => {
    expect(calendarFileName("d0000000-0000-4000-8000-000000000071")).toBe(
      "honeyglow-booking-d0000000-0000-4000-8000-000000000071.ics",
    );
  });
});
