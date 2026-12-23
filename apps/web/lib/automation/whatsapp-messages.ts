/**
 * A11 bot reply text (Phase 7 T1).
 *
 * One place for every WhatsApp bot string, English only for now, so a Tamil
 * catalogue can be added later the same way the site catalogue is localised
 * (docs/SPEC.md §9: interface text in a message catalogue). The strings never
 * invent shop facts: prices, times and names are passed in from the database
 * reads by the bot service.
 */

import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

export interface ServiceLine {
  name: string;
  pricePaise: number;
  durationMinutes: number;
}

export interface SlotLine {
  startsAt: string;
  staffName: string | null;
}

export function menuMessage(): string {
  return [
    "HoneyGlow barber shop. Reply with a number:",
    "1 Book",
    "2 Change or cancel",
    "3 Prices",
    "4 Hours",
    "5 Talk to a person",
    "Reply MENU anytime, or STOP to stop offers.",
  ].join("\n");
}

export function serviceListMessage(services: readonly ServiceLine[]): string {
  return [
    "Choose a service for your booking:",
    ...services.map(
      (service, index) =>
        `${index + 1} ${service.name} - ${formatPaise(service.pricePaise)} (${service.durationMinutes} min)`,
    ),
    "Reply 0 for the main menu.",
  ].join("\n");
}

export function datePromptMessage(serviceName: string): string {
  return [
    `Booking ${serviceName}. Which day?`,
    "Reply TODAY, TOMORROW or a date like 2026-12-24.",
    "Reply 0 for the main menu.",
  ].join("\n");
}

export function slotsMessage(input: {
  serviceName: string;
  dateLabel: string;
  slots: readonly SlotLine[];
  timeZone: string;
}): string {
  return [
    `Free times on ${input.dateLabel} for ${input.serviceName}:`,
    ...input.slots.map(
      (slot, index) =>
        `${index + 1} ${formatTimeInZone(slot.startsAt, input.timeZone)}${
          slot.staffName === null ? "" : ` with ${slot.staffName}`
        }`,
    ),
    "Reply with a number, or 0 for the main menu.",
  ].join("\n");
}

export function noSlotsMessage(dateLabel: string): string {
  return [
    `No free times on ${dateLabel}.`,
    "Reply another day (TODAY, TOMORROW or YYYY-MM-DD), or 0 for the main menu.",
  ].join("\n");
}

export function holdCreatedMessage(input: {
  startsAt: string;
  expiresAt: string;
  bookUrl: string;
  timeZone: string;
}): string {
  return [
    `I've held ${formatTimeInZone(input.startsAt, input.timeZone)} on ${formatDateInZone(
      input.startsAt,
      input.timeZone,
    )} until ${formatTimeInZone(input.expiresAt, input.timeZone)}.`,
    `Finish on the website: ${input.bookUrl}`,
    "Reply 0 for the main menu.",
  ].join("\n");
}

export function slotTakenMessage(): string {
  return "That time was just taken. Here are the latest times:";
}

export function pricesMessage(services: readonly ServiceLine[]): string {
  if (services.length === 0) {
    return "The price list is not available right now. Please call the shop.";
  }

  return [
    "HoneyGlow prices:",
    ...services.map(
      (service) =>
        `${service.name} - ${formatPaise(service.pricePaise)} (${service.durationMinutes} min)`,
    ),
    "Reply MENU for booking or hours.",
  ].join("\n");
}

export function hoursMessage(input: {
  hoursLines: readonly string[];
  closedDay: string | null;
  address: string;
  phoneDisplay: string;
}): string {
  return [
    "HoneyGlow hours:",
    ...input.hoursLines,
    ...(input.closedDay === null ? [] : [`Closed ${input.closedDay}.`]),
    `Find us at ${input.address}. Phone ${input.phoneDisplay}.`,
    "Reply MENU to book.",
  ].join("\n");
}

export interface UpcomingLine {
  startsAt: string;
  status: string;
}

const STATUS_WORDS: Record<string, string> = {
  held: "held",
  confirmed: "confirmed",
  checked_in: "checked in",
};

export function upcomingBookingsMessage(input: {
  bookings: readonly UpcomingLine[];
  manageUrl: string;
  timeZone: string;
}): string {
  return [
    "Your upcoming bookings:",
    ...input.bookings.map(
      (booking) =>
        `- ${formatDateInZone(booking.startsAt, input.timeZone)} at ${formatTimeInZone(
          booking.startsAt,
          input.timeZone,
        )} (${STATUS_WORDS[booking.status] ?? booking.status})`,
    ),
    `Change or cancel: ${input.manageUrl}`,
    "Sign in there with your mobile and a code. Reply 5 to talk to a person.",
  ].join("\n");
}

export function noUpcomingMessage(): string {
  return "I couldn't find an upcoming booking for this number. Reply 1 to book or 5 for a person.";
}

export function handoffSentMessage(): string {
  return "I've passed this to the shop. A person will follow up with you here during shop hours.";
}

export function handoffUnavailableMessage(phoneDisplay: string): string {
  return `I couldn't reach the shop desk right now. Please call ${phoneDisplay} and a person will help.`;
}

export function stopConfirmedMessage(): string {
  return [
    "You're unsubscribed from offers and marketing messages from HoneyGlow.",
    "You'll still get messages about your bookings.",
    "Reply MENU for booking help.",
  ].join("\n");
}

export function catalogueUnavailableMessage(phoneDisplay: string): string {
  return `The service list is unavailable right now. Please call ${phoneDisplay}.`;
}

export function bookingUnavailableMessage(phoneDisplay: string): string {
  return `Booking isn't available right now. Please call ${phoneDisplay} or try again later.`;
}

export function invalidChoiceMessage(): string {
  return "That option isn't on the list. Reply with a number from the message above, or 0 for the main menu.";
}
