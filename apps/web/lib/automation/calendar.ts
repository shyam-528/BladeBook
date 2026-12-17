/**
 * Calendar file (.ics) builder (Phase 5 T3).
 *
 * A1 promises a calendar file with the confirmation (docs/SPEC.md §7). This is
 * a pure, deterministic RFC 5545 builder: the event, the issue time and the
 * zone-independent UTC timestamps are inputs, so it has no clock, network or
 * database access and is fully unit-testable (docs/SPEC.md §4).
 *
 * Only the parts a single appointment needs are written: one VEVENT in a
 * published VCALENDAR. Times are UTC (`...Z`) so every calendar app shows the
 * appointment in the customer's own local time without a VTIMEZONE block.
 * Text is escaped and lines are folded at 75 octets as the RFC requires.
 */

const PRODID = "-//BladeBook//Appointment//EN";
const MAX_LINE_OCTETS = 75;
const encoder = new TextEncoder();

export interface CalendarEventInput {
  /** Stable event identity: the same appointment re-downloaded updates, not duplicates. */
  uid: string;
  /** ISO instant of the start. */
  startsAt: string;
  durationMinutes: number;
  summary: string;
  description?: string;
  location?: string;
  /** When the file was produced (DTSTAMP). */
  now: Date;
}

/** `YYYYMMDDTHHMMSSZ` in UTC, or null for an invalid instant. */
export function icsTimestamp(instant: Date): string | null {
  if (Number.isNaN(instant.getTime())) {
    return null;
  }

  const pad = (value: number) => String(value).padStart(2, "0");

  return (
    `${instant.getUTCFullYear()}${pad(instant.getUTCMonth() + 1)}${pad(instant.getUTCDate())}` +
    `T${pad(instant.getUTCHours())}${pad(instant.getUTCMinutes())}${pad(instant.getUTCSeconds())}Z`
  );
}

/** RFC 5545 text escaping: backslash, semicolon, comma and newlines. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * Folds one content line at 75 octets (RFC 5545 §3.1): continuation lines
 * start with a single space. Counts UTF-8 bytes, never splits a character.
 */
export function foldIcsLine(line: string): string {
  if (encoder.encode(line).length <= MAX_LINE_OCTETS) {
    return line;
  }

  const pieces: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const character of line) {
    const bytes = encoder.encode(character).length;

    // A continuation line carries a leading space, so it has one octet less.
    const limit = pieces.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;

    if (currentBytes + bytes > limit) {
      pieces.push(current);
      current = character;
      currentBytes = bytes;
    } else {
      current += character;
      currentBytes += bytes;
    }
  }

  pieces.push(current);

  return pieces.join("\r\n ");
}

function line(name: string, value: string): string {
  return foldIcsLine(`${name}:${value}`);
}

/**
 * The calendar file for one appointment, or null when the start is invalid.
 * Line endings are CRLF and the file ends with a final CRLF.
 */
export function buildCalendarEvent(input: CalendarEventInput): string | null {
  const startsAt = new Date(input.startsAt);
  const stamp = icsTimestamp(input.now);

  if (Number.isNaN(startsAt.getTime()) || stamp === null) {
    return null;
  }

  const endsAt = new Date(startsAt.getTime() + Math.max(1, input.durationMinutes) * 60_000);
  const start = icsTimestamp(startsAt);
  const end = icsTimestamp(endsAt);

  if (start === null || end === null) {
    return null;
  }

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    line("PRODID", PRODID),
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    line("UID", input.uid),
    line("DTSTAMP", stamp),
    line("DTSTART", start),
    line("DTEND", end),
    line("SUMMARY", escapeIcsText(input.summary)),
    ...(input.description === undefined
      ? []
      : [line("DESCRIPTION", escapeIcsText(input.description))]),
    ...(input.location === undefined ? [] : [line("LOCATION", escapeIcsText(input.location))]),
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${lines.join("\r\n")}\r\n`;
}

/** A safe download name for the file, e.g. `honeyglow-booking-<id>.ics`. */
export function calendarFileName(appointmentId: string): string {
  const safe = appointmentId.replace(/[^a-zA-Z0-9-]/g, "");

  return `honeyglow-booking-${safe.length > 0 ? safe : "appointment"}.ics`;
}
