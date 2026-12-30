import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AvailabilityResponse } from "@/lib/server/availability";
import type { BookingDetails } from "@/lib/server/bookings";
import type { CatalogueService, StaffMember } from "@/lib/server/catalogue";
import type { HoldResponse } from "@/lib/server/holds";
import { BookingFlow } from "./booking-flow";

const timeZone = "Asia/Kolkata";
// Tuesday: the shop's weekly off, so the flow opens on Wednesday.
const today = "2026-12-15";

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

const beardTrim: CatalogueService = {
  id: "d0000000-0000-4000-8000-000000000022",
  slug: "beard-trim",
  name: "Beard trim",
  description: null,
  category: null,
  pricePaise: 12000,
  durationMinutes: 20,
  bufferMinutes: 5,
};

const barberA: StaffMember = {
  id: "a0000000-0000-4000-8000-000000000001",
  displayName: "Barber A",
  title: null,
  bio: null,
  photoUrl: null,
  serviceIds: [haircut.id, beardTrim.id],
};

const slotStartsAt = "2026-12-16T04:30:00.000Z"; // 10:00 AM in Kolkata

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
  timeZone,
  barbers: [{ staffId: barberA.id, displayName: barberA.displayName, slots: [slotStartsAt] }],
  anyBarber: [{ startsAt: slotStartsAt, staffId: barberA.id }],
};

const holdId = "f0000000-0000-4000-8000-000000000001";

function holdResponse(expiresAt = new Date(Date.now() + 5 * 60_000).toISOString()): HoldResponse {
  return {
    id: holdId,
    staffId: barberA.id,
    startsAt: slotStartsAt,
    blockedUntil: "2026-12-16T05:05:00.000Z",
    expiresAt,
    pricePaise: 20000,
    durationMinutes: 30,
    manageToken: "manage-token-123",
  };
}

const booking: BookingDetails = {
  id: holdId,
  status: "confirmed",
  startsAt: slotStartsAt,
  blockedUntil: "2026-12-16T05:05:00.000Z",
  holdExpiresAt: null,
  staffId: barberA.id,
  staffName: "Barber A",
  pricePaise: 20000,
  discountPaise: 0,
  couponCode: null,
  durationMinutes: 30,
  services: [
    { serviceId: haircut.id, name: "Haircut", pricePaise: 20000, durationMinutes: 30, quantity: 1 },
  ],
  depositRequired: false,
  depositPaise: 0,
  manageToken: "manage-token-123",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
type Routes = Record<string, Route>;

interface Deferred {
  holdExpiresAt?: string;
  availabilityError?: boolean;
  bookingError?: { status: number; code: string; message: string; details?: unknown };
  couponError?: { status: number; code: string; message: string };
}

function mockFetch(options: Deferred = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const routes: Routes = {
    "/api/v1/account": () => json({ data: null }),
    "/api/v1/availability/next": (url) =>
      json({
        data: {
          service: url.includes("extra=")
            ? { ...availability.service, pricePaise: 32000, durationMinutes: 50 }
            : availability.service,
          next: availability.anyBarber[0],
          timeZone,
          eligibleStaffIds: [barberA.id],
        },
      }),
    "/api/v1/availability": () =>
      options.availabilityError
        ? json({ error: { code: "BOOKING_UNAVAILABLE", message: "Unavailable." } }, 503)
        : json({ data: availability }),
    "/api/v1/holds": (url, init) =>
      init?.method === "DELETE"
        ? json({ data: { id: holdId, status: "expired" } })
        : json({ data: holdResponse(options.holdExpiresAt) }, 201),
    "/api/v1/coupons/validate": () =>
      options.couponError
        ? json(
            {
              error: {
                code: options.couponError.code,
                message: options.couponError.message,
              },
            },
            options.couponError.status,
          )
        : json({ data: { code: "SAVE10", discountPaise: 2000, totalPaise: 18000 } }),
    "/api/v1/bookings": () =>
      options.bookingError
        ? json(
            {
              error: {
                code: options.bookingError.code,
                message: options.bookingError.message,
                ...(options.bookingError.details === undefined
                  ? {}
                  : { details: options.bookingError.details }),
              },
            },
            options.bookingError.status,
          )
        : json({ data: booking }, 201),
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));

    if (key === undefined) {
      throw new Error(`Unexpected fetch: ${url}`);
    }

    calls.push({ url, init });

    return routes[key]!(url, init);
  });

  vi.stubGlobal("fetch", fetchMock);

  return { calls, fetchMock };
}

function renderFlow(props: Partial<Parameters<typeof BookingFlow>[0]> = {}) {
  return render(
    <BookingFlow
      services={[haircut, beardTrim]}
      staff={[barberA]}
      timeZone={timeZone}
      today={today}
      {...props}
    />,
  );
}

async function goToTimeStep() {
  fireEvent.click(screen.getByRole("checkbox", { name: /^Haircut,/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Barber and time" });
}

async function goToConfirmStep() {
  await goToTimeStep();
  fireEvent.click(await screen.findByRole("button", { name: "10:00 AM, available" }));
  await screen.findByRole("timer");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Confirm" });

  fireEvent.change(screen.getByLabelText("Mobile number"), {
    target: { value: "9876543210" },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Booking flow", () => {
  const limited = {
    code: "RATE_LIMITED",
    message: "Wait",
    status: 429,
    details: { retryAfterSeconds: 62 },
  };

  it("counts down a rejected hold and refreshes openings without reserving again", async () => {
    const { fetchMock } = mockFetch();
    renderFlow();
    await goToTimeStep();
    const button = await screen.findByRole("button", { name: "10:00 AM, available" });
    fetchMock.mockResolvedValueOnce(json({ error: limited }, 429));
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(screen.getByRole("timer")).toHaveTextContent("01:02");
    expect(button).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByRole("timer")).toHaveTextContent("01:00");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "10:00 AM, available" })).toBeEnabled();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/holds"))).toHaveLength(1);
  });

  it("keeps the hold timer separate and re-enables confirmation without resubmitting", async () => {
    const { calls } = mockFetch({ bookingError: limited });
    renderFlow();
    await goToConfirmStep();
    const confirm = screen.getByRole("button", { name: "Confirm booking" });
    await waitFor(() => expect(confirm).toBeEnabled());
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(screen.getByRole("timer", { name: "Time until you can try again" })).toHaveTextContent(
      "01:02",
    );
    expect(screen.getAllByRole("timer")).toHaveLength(2);
    expect(confirm).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(62000);
    });
    expect(confirm).toBeEnabled();
    expect(calls.filter(({ url }) => url.endsWith("/bookings"))).toHaveLength(1);
  });

  it("omits the expander for a short menu", () => {
    renderFlow();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /See more/ })).not.toBeInTheDocument();
  });

  it("keeps linked and newly selected services visible when the list collapses", async () => {
    mockFetch();
    const services = Array.from({ length: 12 }, (_, i) => ({
      ...haircut,
      id: "service-" + i,
      slug: "style-" + i,
      name: "Style " + i,
    }));
    renderFlow({ services, preselectedServices: ["style-11"] });
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    expect(screen.getByRole("checkbox", { name: /^Style 11,/ })).toBeChecked();
    const toggle = screen.getByRole("button", { name: "See more (8)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getAllByRole("checkbox")).toHaveLength(12);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("checkbox", { name: /^Style 7,/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    expect(screen.getByRole("checkbox", { name: /^Style 11,/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /^Style 7,/ })).toBeChecked();
    await screen.findByText(/Next opening/);
  });

  it("refreshes the homepage appointment on its selected day without holding a slot", async () => {
    const { calls } = mockFetch();
    renderFlow({
      preselectedServices: [haircut.id],
      preferredStaffId: barberA.id,
      preferredDate: "2026-12-17",
    });
    await screen.findByRole("button", { name: "10:00 AM, available" });
    const request = calls.find((call) => call.url.includes("/availability?"));
    expect(request?.url).toContain("date=2026-12-17");
    expect(request?.url).toContain("staff=" + barberA.id);
    expect(calls.some((call) => call.url.includes("/holds"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("checkbox", { name: /^Haircut,/ })).toBeChecked();
  });
  it("falls back to reviewing a selection if a shortcut is stale", () => {
    mockFetch();
    renderFlow({ preselectedServices: [haircut.id], preferredDate: "2020-04-02" });
    expect(screen.getByRole("heading", { name: "Choose service" })).toBeInTheDocument();
  });
  it("asks the server for the full selection and sends both IDs to the hold", async () => {
    const { calls } = mockFetch();
    renderFlow({
      preselectedServices: [haircut.id, beardTrim.id],
      preferredStaffId: barberA.id,
      repeat: true,
    });
    await screen.findByText("₹320 · 50 min");
    expect(screen.getByText("Haircut + Beard trim")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "10:00 AM, available" }));
    await screen.findByRole("timer");
    expect(calls.find((c) => c.url.includes("/availability?"))?.url).toContain(
      "extra=" + beardTrim.id,
    );
    const hold = calls.find((c) => c.url === "/api/v1/holds");
    expect(JSON.parse(String(hold?.init?.body))).toEqual({
      serviceId: haircut.id,
      additionalServices: [beardTrim.id],
      startsAt: slotStartsAt,
      staffId: barberA.id,
    });
  });
  it("never silently drops a retired service on a repeat visit", () => {
    renderFlow({ preselectedServices: [haircut.id, "retired"], repeat: true });
    expect(screen.getByText(/Some previous services/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /^Haircut,/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });
  it("offers any barber when the previous barber is no longer eligible", async () => {
    const { calls } = mockFetch();
    renderFlow({ preselectedServices: [haircut.id], preferredStaffId: "former", repeat: true });
    expect(screen.getByText(/Your previous barber/)).toBeInTheDocument();
    await screen.findByText(/Next opening/);
    expect(calls[0]?.url).not.toContain("staff=");
  });

  it("preselects a valid ?service= slug and ignores an unknown one", () => {
    const { unmount } = renderFlow({ preselectedServices: ["haircut"] });

    expect(screen.getByRole("checkbox", { name: /^Haircut,/ })).toBeChecked();

    unmount();
    renderFlow({ preselectedServices: ["not-a-service"] });

    expect(screen.getByRole("checkbox", { name: /^Haircut,/ })).not.toBeChecked();
  });

  it("moves to the time step and focuses its heading", async () => {
    const { calls } = mockFetch();
    renderFlow();

    await goToTimeStep();

    expect(screen.getByRole("heading", { level: 2, name: "Barber and time" })).toHaveFocus();

    const availabilityCall = calls.find((call) => call.url.startsWith("/api/v1/availability?"));

    expect(availabilityCall?.url).toContain(`service=${haircut.id}`);
    expect(availabilityCall?.url).toContain("date=2026-12-16");
  });

  it("shows the server slots and holds one with a countdown", async () => {
    const { calls } = mockFetch();
    renderFlow();
    await goToTimeStep();

    fireEvent.click(await screen.findByRole("button", { name: "10:00 AM, available" }));

    const timer = await screen.findByRole("timer");

    expect(timer).toHaveTextContent(/^0[45]:\d{2}$/);
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();

    const holdCall = calls.find(
      (call) => call.url === "/api/v1/holds" && call.init?.method === "POST",
    );
    const body = JSON.parse(String(holdCall?.init?.body));

    expect(body).toEqual({ serviceId: haircut.id, startsAt: slotStartsAt, anyBarber: true });
  });

  it("shows an expired hold state and disables Continue", async () => {
    mockFetch({ holdExpiresAt: new Date(Date.now() - 1000).toISOString() });
    renderFlow();
    await goToTimeStep();

    fireEvent.click(await screen.findByRole("button", { name: "10:00 AM, available" }));

    expect(await screen.findByText("Your hold expired")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pick another time" })).toBeInTheDocument();
  });

  it("accepts a valid mobile immediately and disables confirmation for invalid numbers", async () => {
    mockFetch();
    renderFlow();
    await goToConfirmStep();

    const button = screen.getByRole("button", { name: "Confirm booking" });
    expect(button).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "1234567890" } });
    expect(button).toBeDisabled();
  });

  it("keeps the two consents separate and unticked by default", async () => {
    mockFetch();
    renderFlow();
    await goToConfirmStep();

    const updates = screen.getByRole("checkbox", { name: "WhatsApp booking updates" });
    const marketing = screen.getByRole("checkbox", {
      name: "Offers and rebooking messages (optional)",
    });

    expect(updates).not.toBeChecked();
    expect(marketing).not.toBeChecked();

    fireEvent.click(marketing);

    expect(marketing).toBeChecked();
    expect(updates).not.toBeChecked();
  });

  it("confirms with the entered consent and shows the server confirmation", async () => {
    const { calls } = mockFetch();
    renderFlow();
    await goToConfirmStep();

    fireEvent.click(screen.getByRole("checkbox", { name: "WhatsApp booking updates" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));

    expect(
      await screen.findByRole("heading", { level: 2, name: "Booking confirmed" }),
    ).toBeInTheDocument();
    expect(screen.getByText(holdId)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy booking reference" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add to calendar" })).toBeVisible();
    expect(screen.getByText("10:00 AM")).toBeVisible();
    expect(screen.getByText("30 min")).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Booking steps" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy private link" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Manage booking" })).toHaveAttribute(
      "href",
      "/my-bookings#id=" + holdId + "&token=manage-token-123",
    );
    expect(screen.getAllByText("₹200").length).toBeGreaterThan(0);

    const confirmCall = calls.find(
      (call) => call.url === "/api/v1/bookings" && call.init?.method === "POST",
    );
    const body = JSON.parse(String(confirmCall?.init?.body));

    expect(body).toMatchObject({
      holdId,
      manageToken: "manage-token-123",
      mobile: "9876543210",
      consent: { bookingMessages: true, marketingMessages: false },
    });
  });

  it("applies a server-priced coupon and sends it with the confirm", async () => {
    const { calls } = mockFetch();
    renderFlow();
    await goToConfirmStep();

    fireEvent.change(screen.getByLabelText("Coupon code (optional)"), {
      target: { value: "save10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText(/Code SAVE10 applied/)).toBeInTheDocument();
    expect(screen.getByText("-₹20")).toBeInTheDocument();
    expect(screen.getByText("₹180")).toBeInTheDocument();

    const validateCall = calls.find((call) => call.url === "/api/v1/coupons/validate");

    expect(validateCall?.init?.method).toBe("POST");
    expect(JSON.parse(String(validateCall?.init?.body))).toEqual({
      holdId,
      code: "SAVE10",
    });

    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    await screen.findByRole("heading", { level: 2, name: "Booking confirmed" });

    const confirmCall = calls.find(
      (call) => call.url === "/api/v1/bookings" && call.init?.method === "POST",
    );

    expect(JSON.parse(String(confirmCall?.init?.body))).toMatchObject({ couponCode: "SAVE10" });
  });

  it("shows a friendly error for an invalid coupon", async () => {
    mockFetch({
      couponError: { status: 404, code: "COUPON_NOT_FOUND", message: "Not valid." },
    });
    renderFlow();
    await goToConfirmStep();

    fireEvent.change(screen.getByLabelText("Coupon code (optional)"), {
      target: { value: "NOPE" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText("That code is not valid.")).toBeInTheDocument();
    expect(screen.queryByText(/Code NOPE applied/)).not.toBeInTheDocument();
  });

  it("shows a specific confirm error when the upcoming limit is reached", async () => {
    mockFetch({
      bookingError: {
        status: 409,
        code: "MAX_UPCOMING_BOOKINGS",
        message: "Limit reached.",
        details: { limit: 2, upcoming: 2 },
      },
    });
    renderFlow();
    await goToConfirmStep();

    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));

    expect(
      await screen.findByText("You already have 2 upcoming bookings. Manage one to book again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage bookings" })).toHaveAttribute(
      "href",
      "/my-bookings",
    );
  });

  it("shows an availability error with a retry that reloads the slots", async () => {
    let failing = true;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.startsWith("/api/v1/availability/next?"))
        return json({
          data: {
            service: availability.service,
            next: availability.anyBarber[0],
            timeZone,
            eligibleStaffIds: [barberA.id],
          },
        });
      if (url.startsWith("/api/v1/availability?")) {
        return failing
          ? json({ error: { code: "BOOKING_UNAVAILABLE", message: "Unavailable." } }, 503)
          : json({ data: availability });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderFlow();
    await goToTimeStep();

    expect(await screen.findByText("Times could not load")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^\d{1,2}:\d{2} (AM|PM), available$/ }),
    ).not.toBeInTheDocument();

    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: "10:00 AM, available" })).toBeInTheDocument();
  });

  it("shows an honest empty state when the catalogue is empty", () => {
    mockFetch();
    renderFlow({ services: [] });

    expect(
      screen.getByRole("heading", { name: "Booking is unavailable right now" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Call the shop" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });

  it("shows the error state when the server catalogue read failed", () => {
    mockFetch();
    renderFlow({ services: [], staff: [], catalogueError: true });

    expect(screen.getByRole("heading", { name: "Services could not load" })).toBeInTheDocument();
  });
});
