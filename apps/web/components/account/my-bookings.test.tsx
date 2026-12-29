import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AvailabilityResponse } from "@/lib/server/availability";
import type { CatalogueService } from "@/lib/server/catalogue";
import type { MyAppointment, MyAppointments, MyPreferences } from "@/lib/server/me";
import { MyBookings } from "./my-bookings";

const SESSION_KEY = "bladebook.customerSession";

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

function appointments(overrides: Partial<MyAppointments> = {}): MyAppointments {
  return {
    customer: { fullName: "Asha", mobile: "9876543210" },
    timeZone: "Asia/Kolkata",
    generatedAt: "2026-12-15T05:00:00.000Z",
    upcoming: [upcoming],
    history: [history],
    ...overrides,
  };
}

function preferences(granted: {
  bookingMessages: boolean;
  marketingMessages: boolean;
}): MyPreferences {
  const consent = (value: boolean) => ({
    granted: value,
    grantedAt: value ? "2026-12-01T05:00:00.000Z" : null,
    revokedAt: null,
    updatedAt: "2026-12-01T05:00:00.000Z",
  });

  return {
    customer: { fullName: "Asha", mobile: "9876543210" },
    consents: {
      bookingMessages: consent(granted.bookingMessages),
      marketingMessages: consent(granted.marketingMessages),
    },
  };
}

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

function loyaltyCard(overrides: Record<string, unknown> = {}) {
  return {
    customer: { fullName: "Asha", mobile: "9876543210" },
    timeZone: "Asia/Kolkata",
    balance: 3,
    stamps: 3,
    stampsRequired: 10,
    lifetimeVisits: 3,
    rewardsEarned: 0,
    recent: [
      {
        id: "ledger-1",
        kind: "earn",
        points: 1,
        reason: "completed_visit",
        appointmentId: "b0000000-0000-4000-8000-000000000002",
        createdAt: "2026-11-01T05:45:00.000Z",
      },
    ],
    referral: { invited: 0, rewarded: 0, joinedByReferral: false },
    ...overrides,
  };
}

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
    "/api/v1/otp": () =>
      json({ data: { sent: true, expiresAt: "2026-12-15T05:10:00.000Z", devCode: "654321" } }, 201),
    "/api/v1/me/session": () =>
      json(
        {
          data: {
            token: "session-token",
            expiresAt: "2026-12-15T07:00:00.000Z",
            customer: { fullName: "Asha" },
          },
        },
        201,
      ),
    "/api/v1/me/appointments/": (url) =>
      url.endsWith("/reschedule")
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
    "/api/v1/me/appointments": () => json({ data: appointments() }),
    "/api/v1/me/preferences": (_url, init) =>
      init?.method === "PATCH"
        ? json({ data: preferences({ bookingMessages: true, marketingMessages: true }) })
        : json({ data: preferences({ bookingMessages: true, marketingMessages: false }) }),
    "/api/v1/me/loyalty": () => json({ data: loyaltyCard() }),
    "/api/v1/me/referrals": () => json({ data: { submitted: true } }, 201),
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

function storeSession() {
  window.sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ token: "session-token", mobile: "9876543210" }),
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("My bookings", () => {
  it("signs in with the mobile and the OTP, then lists appointments", async () => {
    mockFetch();
    render(<MyBookings />);

    fireEvent.change(screen.getByLabelText("Mobile number"), {
      target: { value: "9876543210" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    expect(await screen.findByText("[DEV] Your code")).toBeInTheDocument();
    expect(screen.getByText(/The code is 654321/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("One-time code"), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { level: 2, name: "Upcoming" })).toBeInTheDocument();
    expect(screen.getAllByText("Haircut").length).toBeGreaterThan(0);
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toContain("session-token");
  });

  it("rebooks with public choices only, without the old appointment or customer", async () => {
    storeSession();
    mockFetch();
    render(<MyBookings />);
    expect(await screen.findByRole("link", { name: "Book again" })).toHaveAttribute(
      "href",
      "/book?repeat=1&service=" + haircut.id + "&staff=" + barberAId,
    );
  });
  it("restores a session from sessionStorage on reload", async () => {
    storeSession();
    mockFetch();
    render(<MyBookings />);

    expect(await screen.findByRole("heading", { level: 2, name: "Upcoming" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Sign in" })).not.toBeInTheDocument();
  });

  it("shows honest empty states for no upcoming bookings and no history", async () => {
    storeSession();
    mockFetch({
      "/api/v1/me/appointments": () => json({ data: appointments({ upcoming: [], history: [] }) }),
    });
    render(<MyBookings />);

    expect(await screen.findByText("No upcoming bookings.")).toBeInTheDocument();
    expect(screen.getByText("No past visits yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Book a slot" })).toHaveAttribute("href", "/book");
  });

  it("moves a booking from the reschedule dialog", async () => {
    storeSession();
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
        String(call[0]).endsWith(`/api/v1/me/appointments/${upcoming.id}/reschedule`) &&
        (call[1] as RequestInit | undefined)?.method === "POST",
    );

    expect(JSON.parse(String((post?.[1] as RequestInit | undefined)?.body))).toEqual({
      startsAt: "2026-12-16T06:00:00.000Z",
      staffId: barberAId,
    });
  });

  it("cancels a booking after confirmation", async () => {
    storeSession();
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

  it("saves the two message preferences separately", async () => {
    storeSession();
    const fetchMock = mockFetch();
    render(<MyBookings />);
    await screen.findByRole("heading", { level: 2, name: "Name and messages" });

    const updates = await screen.findByRole("checkbox", {
      name: "WhatsApp booking updates",
    });
    const marketing = screen.getByRole("checkbox", {
      name: "Offers and rebooking messages",
    });

    expect(updates).toBeChecked();
    expect(marketing).not.toBeChecked();

    fireEvent.click(marketing);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Preferences saved.")).toBeInTheDocument();

    const patch = fetchMock.mock.calls.find(
      (call) =>
        String(call[0]) === "/api/v1/me/preferences" &&
        (call[1] as RequestInit | undefined)?.method === "PATCH",
    );

    expect(JSON.parse(String((patch?.[1] as RequestInit | undefined)?.body))).toEqual({
      consents: { bookingMessages: true, marketingMessages: true },
    });
  });

  it("shows the server loyalty card and submits a friend referral", async () => {
    storeSession();
    const fetchMock = mockFetch();
    render(<MyBookings />);

    expect(await screen.findByText("3 of 10 stamps")).toBeInTheDocument();
    expect(screen.getByText("Visit stamp")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Friend's mobile number"), {
      target: { value: "9123456780" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send referral" }));

    expect(
      await screen.findByText(
        "Thanks! We'll credit you both after your friend's first paid visit.",
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();

    const post = fetchMock.mock.calls.find(
      (call) =>
        String(call[0]) === "/api/v1/me/referrals" &&
        (call[1] as RequestInit | undefined)?.method === "POST",
    );

    expect(JSON.parse(String((post?.[1] as RequestInit | undefined)?.body))).toEqual({
      friendMobile: "9123456780",
    });
  });

  it("shows an honest empty loyalty state", async () => {
    storeSession();
    mockFetch({
      "/api/v1/me/loyalty": () =>
        json({
          data: loyaltyCard({
            balance: 0,
            stamps: 0,
            lifetimeVisits: 0,
            rewardsEarned: 0,
            recent: [],
          }),
        }),
    });
    render(<MyBookings />);

    expect(
      await screen.findByText("No stamps yet. Your first completed visit starts the card."),
    ).toBeInTheDocument();
  });

  it("returns to sign-in when the session has expired", async () => {
    storeSession();
    mockFetch({
      "/api/v1/me/appointments": () =>
        json({ error: { code: "SESSION_INVALID", message: "Sign in again." } }, 401),
    });
    render(<MyBookings />);

    expect(await screen.findByRole("heading", { level: 2, name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText("Please sign in again.")).toBeInTheDocument();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });
});
