import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { QueueDisplayResponse } from "@/lib/server/queue";
import { QueueDisplay } from "./queue-display";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const display: QueueDisplayResponse = {
  open: true,
  updatedAt: "2026-12-15T05:00:00.000Z",
  nowServing: [{ ticket: "A01", staffName: "Barber A" }],
  nextTickets: ["A02", "A03"],
  estimatedWaitMinutes: 15,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Queue display", () => {
  it("shows tickets and barber names with the server estimate", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: display })));
    render(<QueueDisplay />);

    expect(await screen.findByText("A01")).toBeInTheDocument();
    expect(screen.getByText("Barber A")).toBeInTheDocument();
    expect(screen.getByText("A02")).toBeInTheDocument();
    expect(screen.getByText("New walk-ins: about 15 min")).toBeInTheDocument();
    expect(screen.getByText(/Updated 10:30 AM/)).toBeInTheDocument();
  });

  it("shows a calm empty state with no invented tickets", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        json({
          data: {
            ...display,
            nowServing: [],
            nextTickets: [],
            estimatedWaitMinutes: null,
          },
        }),
      ),
    );
    render(<QueueDisplay />);

    const empty = await screen.findAllByText("Queue is empty · scan to join");

    expect(empty.length).toBeGreaterThan(0);
    expect(screen.getByText("New walk-ins: ask at the counter")).toBeInTheDocument();
  });

  it("shows a reconnecting state instead of stale positions", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(json({ error: { code: "QUEUE_UNAVAILABLE", message: "Down." } }, 503)),
    );
    render(<QueueDisplay />);

    expect(await screen.findByText("Display reconnecting…")).toBeInTheDocument();
  });
});
