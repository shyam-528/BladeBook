import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CatalogueService, StaffMember } from "@/lib/server/catalogue";
import type { JoinQueueResponse, QueuePublicStatus } from "@/lib/server/queue";
import { QueueJoin } from "./queue-join";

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

const barberA: StaffMember = {
  id: "a0000000-0000-4000-8000-000000000001",
  displayName: "Barber A",
  title: null,
  bio: null,
  photoUrl: null,
  serviceIds: [haircut.id],
};

const joinResponse: JoinQueueResponse = {
  id: "c0000000-0000-4000-8000-000000000001",
  ticket: "A03",
  status: "waiting",
  position: 3,
  estimatedWaitMinutes: 20,
  youAreNext: false,
  joinedAt: "2026-12-15T10:00:00.000Z",
  serviceName: "Haircut",
  staffId: null,
  accessToken: "queue-token",
};

function publicStatus(entry: QueuePublicStatus["entry"] = null): QueuePublicStatus {
  return {
    open: true,
    waitingCount: 3,
    inServiceCount: 1,
    estimatedWaitMinutes: 20,
    nowServing: [{ ticket: "A01", staffName: "Barber A" }],
    nextTickets: ["A02"],
    entry,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface Options {
  entryResponse?: () => Response;
  joinResponse?: () => Response;
}

function mockFetch(options: Options = {}) {
  const entry: QueuePublicStatus["entry"] = {
    entryId: joinResponse.id,
    ticket: "A03",
    status: "waiting",
    position: 1,
    estimatedWaitMinutes: 5,
    youAreNext: true,
    joinedAt: joinResponse.joinedAt,
    serviceName: "Haircut",
    staffId: null,
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);

    if (url.startsWith("/api/v1/services")) {
      return json({ data: { services: [haircut], timeZone: "Asia/Kolkata" } });
    }

    if (url.startsWith("/api/v1/staff")) {
      return json({ data: { staff: [barberA] } });
    }

    if (url.startsWith("/api/v1/queue")) {
      if (init?.method === "POST") {
        return options.joinResponse?.() ?? json({ data: joinResponse }, 201);
      }

      if (url.includes("entry=")) {
        return options.entryResponse?.() ?? json({ data: publicStatus(entry) });
      }

      return json({ data: publicStatus() });
    }

    throw new Error(`Unexpected fetch: ${url}`);
  });

  vi.stubGlobal("fetch", fetchMock);

  return fetchMock;
}

async function chooseServiceAndMobile() {
  // Wait for the catalogue option itself: setting the select before the
  // services response lands drops the value in jsdom.
  await screen.findByRole("option", { name: "Haircut" });
  fireEvent.change(screen.getByLabelText("Service"), {
    target: { value: "haircut" },
  });
  fireEvent.change(screen.getByLabelText("Mobile number"), {
    target: { value: "9876543210" },
  });
}

function joinRequestBody(fetchMock: ReturnType<typeof mockFetch>): Record<string, unknown> {
  const call = [...fetchMock.mock.calls]
    .reverse()
    .find(([, init]) => (init as RequestInit | undefined)?.method === "POST");

  if (call === undefined) {
    throw new Error("Expected a POST to join the queue");
  }

  return JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>;
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Queue join", () => {
  it("shows the shop status and the join form", async () => {
    mockFetch();
    render(<QueueJoin />);

    expect(await screen.findByText("Open now")).toBeInTheDocument();
    expect(screen.getByText("Estimated wait: 20 min")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join queue" })).toBeInTheDocument();
  });

  it("shows the booking-message consent unticked by default, with no marketing opt-in", async () => {
    mockFetch();
    render(<QueueJoin />);

    await screen.findByRole("option", { name: "Haircut" });

    const checkbox = screen.getByRole("checkbox", { name: /WhatsApp queue updates/ });

    expect(checkbox).not.toBeChecked();
    expect(checkbox.closest("label")).toHaveClass("min-h-touch");
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.queryByRole("checkbox", { name: /offers|marketing/i })).toBeNull();
    expect(
      screen.getByText("Optional. Your position is shown on screen either way."),
    ).toBeInTheDocument();
  });

  it("sends consentBookingMessages false when the checkbox is left unticked", async () => {
    const fetchMock = mockFetch();
    render(<QueueJoin />);
    await chooseServiceAndMobile();

    fireEvent.click(screen.getByRole("button", { name: "Join queue" }));

    expect(await screen.findByText("You are #1 in line")).toBeInTheDocument();
    expect(joinRequestBody(fetchMock)).toHaveProperty("consentBookingMessages", false);
  });

  it("sends consentBookingMessages true only when the checkbox is ticked", async () => {
    const fetchMock = mockFetch();
    render(<QueueJoin />);
    await chooseServiceAndMobile();

    const checkbox = screen.getByRole("checkbox", { name: /WhatsApp queue updates/ });
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Join queue" }));

    expect(await screen.findByText("You are #1 in line")).toBeInTheDocument();
    expect(joinRequestBody(fetchMock)).toHaveProperty("consentBookingMessages", true);
  });

  it("validates the service and the mobile before joining", async () => {
    const fetchMock = mockFetch();
    render(<QueueJoin />);

    await screen.findByRole("option", { name: "Haircut" });
    fireEvent.click(screen.getByRole("button", { name: "Join queue" }));

    expect(await screen.findByText("Choose a service.")).toBeInTheDocument();
    expect(screen.getByText("Enter a 10-digit mobile number.")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === "POST"),
    ).toBe(false);
  });

  it("joins and shows the server position, ticket and estimate", async () => {
    mockFetch();
    render(<QueueJoin />);
    await chooseServiceAndMobile();

    fireEvent.click(screen.getByRole("button", { name: "Join queue" }));

    expect(await screen.findByText("You are #1 in line")).toBeInTheDocument();
    expect(screen.getByText("Ticket A03")).toBeInTheDocument();
    expect(screen.getByText("Estimated wait: 5 min")).toBeInTheDocument();
    expect(screen.getByText("You are next.")).toBeInTheDocument();
    expect(window.sessionStorage.getItem("bladebook.queueEntry")).toContain(joinResponse.id);
  });

  it("restores a saved ticket on reload and checks its position without joining again", async () => {
    window.sessionStorage.setItem("bladebook.queueEntry", JSON.stringify(joinResponse));
    const api = mockFetch();
    render(<QueueJoin />);
    expect(await screen.findByText("You are #1 in line")).toBeVisible();
    expect(screen.getByText("Ticket A03")).toBeVisible();
    expect(api.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("refreshes the position on demand", async () => {
    let entryCalls = 0;
    mockFetch({
      entryResponse: () => {
        entryCalls += 1;
        const position = entryCalls === 1 ? 1 : 2;

        return json({
          data: publicStatus({
            entryId: joinResponse.id,
            ticket: "A03",
            status: "waiting",
            position,
            estimatedWaitMinutes: position * 5,
            youAreNext: position === 1,
            joinedAt: joinResponse.joinedAt,
            serviceName: "Haircut",
            staffId: null,
          }),
        });
      },
    });
    render(<QueueJoin />);
    await chooseServiceAndMobile();
    fireEvent.click(screen.getByRole("button", { name: "Join queue" }));
    await screen.findByText("You are #1 in line");

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("You are #2 in line")).toBeInTheDocument();
  });

  it("shows the closed message from the server", async () => {
    mockFetch({
      joinResponse: () =>
        json({ error: { code: "QUEUE_CLOSED", message: "The shop is closed right now." } }, 409),
    });
    render(<QueueJoin />);
    await chooseServiceAndMobile();

    fireEvent.click(screen.getByRole("button", { name: "Join queue" }));

    expect(await screen.findByText("The shop is closed right now.")).toBeInTheDocument();
  });

  it("says the place is gone when the entry cannot be found", async () => {
    mockFetch({
      entryResponse: () => json({ error: { code: "QUEUE_NOT_FOUND", message: "Not found." } }, 404),
    });
    render(<QueueJoin />);
    await chooseServiceAndMobile();

    fireEvent.click(screen.getByRole("button", { name: "Join queue" }));

    expect(await screen.findByText("You are no longer in the queue.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join again" })).toBeInTheDocument();
    expect(window.sessionStorage.getItem("bladebook.queueEntry")).toBeNull();
  });
});
