import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { SystemHealth } from "@/lib/data/system-health";
import { t } from "@/lib/messages";

import { SystemHealthCard } from "./system-health";

function health(overrides: Partial<SystemHealth> = {}): SystemHealth {
  return {
    outbox: [],
    webhooks: [],
    backupChecks: "not_implemented",
    readAt: "2026-12-17T12:00:00.000Z",
    ...overrides,
  };
}

describe("SystemHealthCard", () => {
  it("shows an empty state and never claims a healthy backup", () => {
    render(<SystemHealthCard health={health()} />);

    expect(
      screen.getByRole("heading", { name: t("admin.today.systemHealth.heading") }),
    ).toBeInTheDocument();
    expect(screen.getByText(t("admin.today.systemHealth.empty"))).toBeInTheDocument();
    expect(screen.getByText(t("admin.today.systemHealth.backup"))).toBeInTheDocument();
  });

  it("lists a failed outbox row and a failed webhook with their error", () => {
    render(
      <SystemHealthCard
        health={health({
          outbox: [
            {
              id: "o-1",
              dedupeKey: "a25_weekly_report:none:2026-W51",
              lastError: "channel_unavailable: channel_not_configured",
              failedAt: "2026-12-17T10:00:00.000Z",
            },
          ],
          webhooks: [
            {
              id: "w-1",
              provider: "razorpay",
              eventType: "payment.captured",
              error: "signature mismatch",
              receivedAt: "2026-12-17T10:05:00.000Z",
            },
          ],
        })}
      />,
    );

    expect(screen.getByText(/a25_weekly_report/)).toBeInTheDocument();
    expect(
      screen.getByText(/channel_unavailable: channel_not_configured/),
    ).toBeInTheDocument();
    expect(screen.getByText(/razorpay payment.captured/)).toBeInTheDocument();
    expect(screen.getByText(/signature mismatch/)).toBeInTheDocument();
  });

  it("reports a read failure instead of an all-clear", () => {
    render(<SystemHealthCard health={null} />);

    expect(
      screen.getByText(t("admin.today.systemHealth.unavailable")),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(t("admin.today.systemHealth.empty")),
    ).not.toBeInTheDocument();
  });
});
