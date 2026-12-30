import { fireEvent, render, screen } from "@testing-library/react";
import { moveOptionsAction } from "@/app/admin/desk-actions";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/admin/today-actions", () => ({
  collectPaymentAction: vi.fn(),
  appointmentStatusAction: vi.fn(),
  phoneBookingAction: vi.fn(),
  walkinAction: vi.fn(),
  refreshTodayAction: vi.fn(),
}));
vi.mock("@/app/admin/desk-actions", () => ({
  changeAtDeskAction: vi.fn(),
  moveOptionsAction: vi.fn(),
}));

import type { TodayBoard as TodayBoardData } from "@/lib/server/admin-today";

import { TodayBoard } from "./today-board";

const BARBER_A = "staff-barber";
const QUEUE_ID = "44444444-4444-4444-8444-444444444444";

function board(overrides: Partial<TodayBoardData> = {}): TodayBoardData {
  return {
    dateKey: "2026-12-21",
    todayKey: "2026-12-21",
    nowIso: "2026-12-21T00:00:00.000Z",
    dateLabel: "Monday 21 December 2026",
    timeZone: "Asia/Kolkata",
    role: "owner",
    columns: [
      {
        staffId: BARBER_A,
        staffName: "Demo Barber A",
        appointments: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            status: "confirmed",
            source: "online",
            startsAt: "2026-12-21T04:30:00.000Z",
            endsAt: "2026-12-21T05:05:00.000Z",
            durationMinutes: 30,
            pricePaise: 20000,
            staffId: BARBER_A,
            staffName: "Demo Barber A",
            customerName: "Test Customer 1",
            customerMobile: "+91 ••••• 9732",
            services: ["Haircut"],
            paymentState: "unpaid",
            balancePaise: 20000,
            needsAttention: false,
          },
          {
            id: "55555555-5555-4555-8555-555555555555",
            status: "checked_in",
            source: "phone",
            startsAt: "2026-12-21T05:30:00.000Z",
            endsAt: "2026-12-21T06:05:00.000Z",
            durationMinutes: 30,
            pricePaise: 20000,
            staffId: BARBER_A,
            staffName: "Demo Barber A",
            customerName: "Test Customer 2",
            customerMobile: "+91 ••••• 0012",
            services: ["Haircut"],
            paymentState: "paid",
            needsAttention: false,
          },
        ],
      },
    ],
    queue: [
      {
        id: QUEUE_ID,
        ticket: "444444",
        position: 1,
        name: "Demo Walk-in Guest",
        mobile: "+91 ••••• 0099",
        serviceName: "Beard trim",
        staffId: BARBER_A,
        staffName: "Demo Barber A",
        status: "waiting",
        joinedAt: "2026-12-21T04:40:00.000Z",
        startedAt: null,
        waitMinutes: 20,
      },
    ],
    attentionCount: 0,
    can: { viewAllBarbers: true, phoneBooking: true, manageWalkins: true },
    services: [],
    barbers: [],
    catalogueAvailable: true,
    ...overrides,
  };
}

describe("TodayBoard", () => {
  it("offers desk actions only for upcoming, confirmed appointments", () => {
    const view = render(<TodayBoard board={board({ role: "receptionist" })} />);
    expect(screen.getAllByRole("button", { name: "Reschedule" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Cancel booking" })).toHaveLength(1);
    view.rerender(<TodayBoard board={board({ nowIso: "2026-12-21T04:30:00.000Z" })} />);
    expect(screen.queryByRole("button", { name: "Reschedule" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel booking" })).not.toBeInTheDocument();
  });

  it("never mixes today's live queue and check-in actions into a future schedule", () => {
    render(<TodayBoard board={board({ todayKey: "2026-12-20" })} />);
    expect(screen.getByRole("link", { name: "Back to today" })).toHaveAttribute("href", "/admin");
    expect(screen.queryByRole("button", { name: "Check in" })).not.toBeInTheDocument();
    expect(screen.queryByText("Demo Walk-in Guest")).not.toBeInTheDocument();
  });

  it("keeps the move disabled if the desk cannot find a slot or load a date", async () => {
    vi.mocked(moveOptionsAction)
      .mockResolvedValueOnce({ error: "unavailable" })
      .mockResolvedValueOnce({ slots: [] });
    render(<TodayBoard board={board()} />);
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    expect(await screen.findByText(/Unable to verify the booking/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText(/No other times available/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move booking" })).toBeDisabled();
  });

  it("renders one h1, a barber column and each status as text", () => {
    render(<TodayBoard board={board()} />);

    expect(screen.getByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Demo Barber A" })).toBeInTheDocument();
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Checked in")).toBeInTheDocument();
    expect(screen.getByText("Test Customer 1")).toBeInTheDocument();
    expect(screen.getByText("+91 ••••• 9732")).toBeInTheDocument();
    expect(screen.getAllByText(/Haircut/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹200").length).toBeGreaterThan(0);
  });

  it("offers the progress actions the status allows", () => {
    render(<TodayBoard board={board()} />);

    expect(screen.getByRole("button", { name: "Check in" })).toBeInTheDocument();
    // One for the checked-in appointment, one for the waiting walk-in.
    expect(screen.getAllByRole("button", { name: "Start" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();
  });

  it("shows the walk-in queue and the call-next action to the front desk", () => {
    render(<TodayBoard board={board()} />);

    expect(screen.getByRole("heading", { level: 2, name: "Walk-in queue" })).toBeInTheDocument();
    expect(screen.getByText("Demo Walk-in Guest")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Call next" })).toBeInTheDocument();
  });

  it("hides phone booking and walk-in actions from a barber", () => {
    render(
      <TodayBoard
        board={board({
          role: "barber",
          can: { viewAllBarbers: false, phoneBooking: false, manageWalkins: false },
        })}
      />,
    );

    expect(screen.queryByRole("button", { name: "New booking" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reschedule" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel booking" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Schedule date")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Call next" })).not.toBeInTheDocument();
    expect(screen.getByText("Showing your own chair only.")).toBeInTheDocument();
  });

  it("labels a payment state a barber cannot see honestly, not as 'Pay at shop'", () => {
    render(
      <TodayBoard
        board={board({
          role: "barber",
          can: { viewAllBarbers: false, phoneBooking: false, manageWalkins: false },
          columns: [
            {
              staffId: BARBER_A,
              staffName: "Demo Barber A",
              appointments: [
                {
                  ...board().columns[0]!.appointments[0]!,
                  paymentState: "hidden",
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByText(/Payment status not visible to your role/)).toBeInTheDocument();
    expect(screen.queryByText(/Pay at shop/)).not.toBeInTheDocument();
  });

  it("renders an honest empty state with no fake rows", () => {
    render(
      <TodayBoard
        board={board({
          columns: [],
          queue: [],
          can: { viewAllBarbers: true, phoneBooking: true, manageWalkins: true },
        })}
      />,
    );

    expect(screen.getByText("Nothing booked today.")).toBeInTheDocument();
    expect(screen.getByText("No one waiting.")).toBeInTheDocument();
  });

  it("announces late arrivals", () => {
    render(
      <TodayBoard
        board={board({
          attentionCount: 2,
          columns: [
            {
              staffId: BARBER_A,
              staffName: "Demo Barber A",
              appointments: [
                {
                  ...board().columns[0]!.appointments[0]!,
                  needsAttention: true,
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("2 late arrivals waiting")).toBeInTheDocument();
    expect(screen.getByText("Late")).toBeInTheDocument();
  });
});

it("offers collection on the unpaid visit only, with no default tender", () => {
  render(<TodayBoard board={board()} />);
  const collect = screen.getByRole("button", { name: /Collect ₹200/ });
  fireEvent.click(collect);
  expect(screen.getByRole("button", { name: "Confirm payment" })).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "UPI" }));
  expect(screen.getByText(/Check the credit/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Confirm payment" })).toBeEnabled();
});
