import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AvailabilityResponse } from "@/lib/server/availability";
import type { CatalogueService } from "@/lib/server/catalogue";
import type { MyAppointment } from "@/lib/server/me";
import { privatePath, rememberBooking, savedBookings } from "@/lib/guest-bookings";
import { MyBookings } from "./my-bookings";

const haircut: CatalogueService = {
  id: "d0000000-0000-4000-8000-000000000021",
  slug: "haircut",
  name: "Haircut",
  description: null,
  category: null,
  pricePaise: 20000,
  durationMinutes: 30,
  bufferMinutes: 5,
};

const barberAId = "a0000000-0000-4000-8000-000000000001";

const upcoming: MyAppointment = {
  id: "b0000000-0000-4000-8000-000000000001",
  status: "confirmed",
  startsAt: "2026-12-16T05:00:00.000Z",
  blockedUntil: "2026-12-16T05:35:00.000Z",
  durationMinutes: 30,
  pricePaise: 20000,
  staffId: barberAId,
  staffName: "Barber A",
  services: [
    { serviceId: haircut.id, name: "Haircut", pricePaise: 20000, durationMinutes: 30, quantity: 1 },
  ],
  createdAt: "2026-12-01T05:00:00.000Z",
  cancelledAt: null,
};

const history: MyAppointment = {
  ...upcoming,
  id: "b0000000-0000-4000-8000-000000000002",
  status: "completed",
  startsAt: "2026-11-01T05:00:00.000Z",
  blockedUntil: "2026-11-01T05:35:00.000Z",
};

const availability: AvailabilityResponse = {
  service: {
    id: haircut.id,
    slug: haircut.slug,
    name: haircut.name,
    pricePaise: haircut.pricePaise,
    durationMinutes: haircut.durationMinutes,
    bufferMinutes: haircut.bufferMinutes,
  },
  from: "2026-12-16",
  to: "2026-12-16",
  timeZone: "Asia/Kolkata",
  barbers: [
    {
      staffId: barberAId,
      displayName: "Barber A",
      slots: ["2026-12-16T06:00:00.000Z"],
    },
  ],
  anyBarber: [{ startsAt: "2026-12-16T06:00:00.000Z", staffId: barberAId }],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
type Routes = Record<string, Route>;

function mockFetch(overrides: Routes = {}) {
  const routes: Routes = {
    "/api/v1/account": () => json({ data: null }),
    "/api/v1/bookings/": (url) =>
      url.endsWith(upcoming.id)
        ? json({ data: upcoming })
        : url.endsWith(history.id)
          ? json({ data: history })
          : url.endsWith("/reschedule")
            ? json({
                data: {
                  ...upcoming,
                  startsAt: "2026-12-17T06:00:00.000Z",
                  previousStartsAt: upcoming.startsAt,
                },
              })
            : json({
                data: {
                  id: upcoming.id,
                  status: "cancelled",
                  startsAt: upcoming.startsAt,
                  late: false,
                  freeCancellationUntil: "2026-12-16T03:00:00.000Z",
                },
              }),
    "/api/v1/services": () => json({ data: { services: [haircut], timeZone: "Asia/Kolkata" } }),
    "/api/v1/availability": () => json({ data: availability }),
    ...overrides,
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));

    if (key === undefined) {
      throw new Error(`Unexpected fetch: ${url}`);
    }

    return routes[key]!(url, init);
  });

  vi.stubGlobal("fetch", fetchMock);

  return fetchMock;
}

const access = { id: upcoming.id, token: "x".repeat(32) };
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-15T03:00:00Z"));
  window.history.replaceState(null, "", "/my-bookings");
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("My bookings", () => {
  it("rebooks with public choices only, without the old appointment or customer", async () => {
    rememberBooking({ ...access, id: history.id });
    mockFetch();
    render(<MyBookings />);
    expect(await screen.findByRole("link", { name: "Book again" })).toHaveAttribute(
      "href",
      "/book?repeat=1&service=" + haircut.id + "&staff=" + barberAId,
    );
  });
  it("moves a booking from the reschedule dialog", async () => {
    rememberBooking(access);
    const fetchMock = mockFetch();
    render(<MyBookings />);
    await screen.findByRole("heading", { level: 2, name: "Upcoming" });

    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));

    expect(
      await screen.findByRole("heading", { level: 2, name: "Reschedule booking" }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "11:30 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Move booking" }));

    expect(await screen.findByText(/Your booking was moved to/)).toBeInTheDocument();

    const post = fetchMock.mock.calls.find(
      (call) =>
        String(call[0]).endsWith(`/api/v1/bookings/${upcoming.id}/reschedule`) &&
        (call[1] as RequestInit | undefined)?.method === "POST",
    );

    expect(JSON.parse(String((post?.[1] as RequestInit | undefined)?.body))).toEqual({
      startsAt: "2026-12-16T06:00:00.000Z",
      staffId: barberAId,
    });
  });

  it("cancels a booking after confirmation", async () => {
    rememberBooking(access);
    mockFetch();
    render(<MyBookings />);
    await screen.findByRole("heading", { level: 2, name: "Upcoming" });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      await screen.findByRole("heading", { level: 2, name: "Cancel this booking?" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByText("Booking cancelled.")).toBeInTheDocument();
  });
  it("does not load any profile without a private link", async () => {
    const api = mockFetch();
    render(<MyBookings />);
    expect(await screen.findByText("No upcoming bookings.")).toBeVisible();
    expect(api.mock.calls.map((call) => call[0])).toEqual(["/api/v1/account"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
  it("opens just the linked appointment and clears access on request", async () => {
    window.history.replaceState(null, "", privatePath(access));
    const api = mockFetch();
    render(<MyBookings />);
    expect(await screen.findByRole("button", { name: "Reschedule" })).toBeVisible();
    expect(window.location.hash).toBe("");
    expect(savedBookings()).toEqual([access]);
    expect(
      new Headers(
        api.mock.calls.find((call) => String(call[0]).endsWith(upcoming.id))?.[1]?.headers,
      ).get("Authorization"),
    ).toBe("Bearer " + access.token);
    fireEvent.click(screen.getByRole("button", { name: "Clear this tab" }));
    expect(savedBookings()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Reschedule" })).toBeNull();
  });
  it("uses only the signed-in history even with an unrelated saved guest link", async () => {
    rememberBooking(access);
    const api = mockFetch({
      "/api/v1/account": () =>
        json({
          data: { username: "customer_a", fullName: "Test account", mobile: "+919876543210" },
        }),
      "/api/v1/me/appointments": () => json({ data: { upcoming: [], history: [history] } }),
    });
    render(<MyBookings />);
    expect(await screen.findByRole("link", { name: "Book again" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reschedule" })).toBeNull();
    expect(api.mock.calls.some(([url]) => String(url).includes("/bookings/"))).toBe(false);
  });
  it("rejects malformed links without making a request", async () => {
    window.history.replaceState(null, "", "/my-bookings#id=../users&token=bad");
    const api = mockFetch();
    render(<MyBookings />);
    expect(await screen.findByText("Your bookings could not load")).toBeVisible();
    expect(api.mock.calls.map((call) => call[0])).toEqual(["/api/v1/account"]);
  });
});
