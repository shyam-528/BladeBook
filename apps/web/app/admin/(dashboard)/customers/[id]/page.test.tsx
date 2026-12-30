import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const customersService = vi.hoisted(() => ({ loadCustomerDetail: vi.fn() }));
const navigation = vi.hoisted(() => ({ notFound: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-customers", () => customersService);
vi.mock("next/navigation", () => navigation);
vi.mock("@/app/admin/customers-actions", () => ({
  revealCustomerMobileAction: vi.fn(),
  saveCustomerNoteAction: vi.fn(),
}));

import { t } from "@/lib/messages";
import type { CustomerDetail } from "@/lib/server/admin-customers";

import AdminCustomerDetailPage from "./page";

const ACTOR = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };
const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";

function detail(overrides: Partial<CustomerDetail> = {}): CustomerDetail {
  return {
    id: CUSTOMER_ID,
    loginId: "member_one",
    fullName: "Test Customer",
    mobileMasked: "+91 ••••• 3210",
    notes: "Prefers a low fade",
    consent: {
      booking: {
        granted: true,
        grantedAt: "2026-11-01T05:00:00.000Z",
        revokedAt: null,
      },
      marketing: {
        granted: false,
        grantedAt: "2026-10-01T05:00:00.000Z",
        revokedAt: "2026-11-15T05:00:00.000Z",
      },
    },
    noShowCount: 2,
    lastVisitAt: "2026-12-10T05:00:00.000Z",
    totalVisits: 4,
    upcoming: [
      {
        id: "a1",
        status: "confirmed",
        startsAt: "2026-12-22T05:00:00.000Z",
        pricePaise: 20000,
        staffName: "Demo Barber A",
        services: ["Haircut"],
      },
    ],
    history: [
      {
        id: "a2",
        status: "no_show",
        startsAt: "2026-12-01T05:00:00.000Z",
        pricePaise: 12000,
        staffName: null,
        services: ["Beard trim"],
      },
    ],
    canRevealMobile: true,
    canEditNotes: true,
    ...overrides,
  };
}

async function renderPage(id = CUSTOMER_ID) {
  const ui = await AdminCustomerDetailPage({ params: Promise.resolve({ id }) } as never);
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  customersService.loadCustomerDetail.mockResolvedValue({ status: "ok", data: detail() });
});

describe("Customer detail page", () => {
  it("renders the customer with a masked mobile and never the raw number", async () => {
    await renderPage();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Test Customer" })).toBeInTheDocument();
    expect(screen.getByText(/\+91 ••••• 3210/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("+919876543210");
    expect(
      screen.getByRole("button", { name: t("admin.customers.detail.reveal") }),
    ).toBeInTheDocument();
  });

  it("shows consent as text with grant and revoke timestamps", async () => {
    await renderPage();

    expect(screen.getByText(t("admin.customers.detail.consentBooking"))).toBeInTheDocument();
    expect(screen.getByText(t("admin.customers.detail.consentMarketing"))).toBeInTheDocument();
    expect(screen.getByText("On")).toBeInTheDocument();
    expect(screen.getByText("Off")).toBeInTheDocument();
    expect(screen.getByText(/Granted .*2026/)).toBeInTheDocument();
    expect(screen.getByText(/Revoked .*2026/)).toBeInTheDocument();
    expect(screen.getByText(/Last granted .*2026/)).toBeInTheDocument();
  });

  it("shows the no-show count, visits and both appointment lists", async () => {
    await renderPage();

    expect(screen.getByText("No-shows")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("Completed visits")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: t("admin.customers.detail.upcomingTitle") }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: t("admin.customers.detail.historyTitle") }),
    ).toBeInTheDocument();
    expect(screen.getByText("Haircut")).toBeInTheDocument();
    expect(screen.getByText("Beard trim")).toBeInTheDocument();
    expect(screen.getByText("No-show")).toBeInTheDocument();
    expect(screen.getByText(/₹200/)).toBeInTheDocument();
  });

  it("gives the owner the style-note form", async () => {
    await renderPage();

    expect(
      screen.getByRole("textbox", { name: t("admin.customers.detail.notesLabel") }),
    ).toHaveValue("Prefers a low fade");
    expect(
      screen.getByRole("button", { name: t("admin.customers.detail.notesSave") }),
    ).toBeInTheDocument();
  });

  it("gives the receptionist a read-only note and no edit form", async () => {
    customersService.loadCustomerDetail.mockResolvedValue({
      status: "ok",
      data: detail({ canEditNotes: false }),
    });

    await renderPage();

    expect(screen.getByText("Prefers a low fade")).toBeInTheDocument();
    expect(screen.getByText(t("admin.customers.detail.notesReadOnly"))).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: t("admin.customers.detail.notesLabel") }),
    ).not.toBeInTheDocument();
  });

  it("shows the error state with a retry", async () => {
    customersService.loadCustomerDetail.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "raw", status: 503 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.customers.detail.errorTitle"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("admin.customers.detail.retry") })).toHaveAttribute(
      "href",
      `/admin/customers/${CUSTOMER_ID}`,
    );
  });

  it("uses not-found for a customer that does not exist", async () => {
    customersService.loadCustomerDetail.mockResolvedValue({
      status: "error",
      error: { code: "NOT_FOUND", message: "raw", status: 404 },
    });

    await renderPage();

    expect(navigation.notFound).toHaveBeenCalled();
  });
});
