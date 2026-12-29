import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { BarberDirectory, BarberProfile, HolidaySummary } from "@/lib/data/staff";
import { t } from "@/lib/messages";
import {
  BarbersSkeleton,
  BarbersView,
  formatTime,
  formatTimeRange,
  formatWeekdayRun,
  groupDaysByHours,
  todayInKolkata,
  upcomingClosedHolidays,
  weekdayFromName,
} from "./barbers-directory";

const workRanges = [
  { opensAt: "09:00", closesAt: "13:00" },
  { opensAt: "14:00", closesAt: "18:00" },
];

const barber: BarberProfile = {
  id: "d0000000-0000-4000-8000-000000000003",
  displayName: "Barber A",
  title: "Barber",
  bio: "A classic barber.",
  photoUrl: null,
  skills: [
    { id: "svc-haircut", name: "Haircut" },
    { id: "svc-beard", name: "Beard trim" },
  ],
  workingDays: [
    { weekday: 0, ranges: workRanges },
    { weekday: 1, ranges: workRanges },
    // Tuesday row in the database, but the shop is closed that day.
    { weekday: 2, ranges: [{ opensAt: "09:00", closesAt: "18:00" }] },
    { weekday: 3, ranges: workRanges },
    { weekday: 4, ranges: workRanges },
    { weekday: 5, ranges: workRanges },
    { weekday: 6, ranges: workRanges },
  ],
};

function directoryWith(overrides: Partial<BarberDirectory> = {}): BarberDirectory {
  return { barbers: [barber], holidays: [], ...overrides };
}

describe("Barbers view", () => {
  it("renders each barber with name, title, bio, skills and working days", () => {
    render(<BarbersView result={{ status: "ok", data: directoryWith() }} nodeEnv="development" />);

    expect(screen.getByRole("heading", { level: 2, name: "Barber A" })).toBeInTheDocument();
    expect(screen.getByText("Barber")).toBeInTheDocument();
    expect(screen.getByText("A classic barber.")).toBeInTheDocument();
    expect(screen.getByText("Haircut · Beard trim")).toBeInTheDocument();

    const workingDays = screen.getByText(t("barbers.workingDays.label")).closest("div");
    expect(workingDays).toHaveTextContent("Mon, Wed–Sun · 9:00 AM – 1:00 PM, 2:00 PM – 6:00 PM");
    expect(workingDays).toHaveTextContent("Shop closed on Tuesday.");
    // The closed weekday's hours are not advertised as a working day.
    expect(workingDays).not.toHaveTextContent("9:00 AM – 6:00 PM");
  });

  it("shows a service-specific loading state before the server answers", () => {
    render(<BarbersView result={{ status: "ok", data: directoryWith() }} nodeEnv="development" />);

    const nextFree = screen.getByText(t("barbers.nextFree.label")).closest("div");

    expect(screen.getByText(t("barbers.nextFree.label"))).toBeInTheDocument();
    expect(nextFree).toHaveTextContent(t("selection.checking"));
    expect(nextFree).not.toHaveTextContent(/\d{1,2}:\d{2}\s?(AM|PM)/);
  });

  it("links to the booking entry point for each barber", () => {
    render(<BarbersView result={{ status: "ok", data: directoryWith() }} nodeEnv="development" />);

    expect(screen.getByRole("link", { name: "Book with Barber A" })).toHaveAttribute(
      "href",
      "/book?service=svc-haircut&staff=" + barber.id,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "svc-beard" } });
    expect(screen.getByRole("link", { name: "Book with Barber A" })).toHaveAttribute(
      "href",
      "/book?service=svc-beard&staff=" + barber.id,
    );
  });

  it("uses initials in both environments without a portrait", () => {
    const { rerender } = render(
      <BarbersView result={{ status: "ok", data: directoryWith() }} nodeEnv="development" />,
    );

    expect(screen.getByText("BA")).toBeInTheDocument();

    rerender(<BarbersView result={{ status: "ok", data: directoryWith() }} nodeEnv="production" />);

    expect(screen.queryByText(/DEV PLACEHOLDER: staff photo/)).not.toBeInTheDocument();
    expect(screen.getByText("BA")).toBeInTheDocument();
  });

  it("uses next/image with alt text when a real photo exists", () => {
    render(
      <BarbersView
        result={{
          status: "ok",
          data: directoryWith({ barbers: [{ ...barber, photoUrl: "https://example.test/a.jpg" }] }),
        }}
        nodeEnv="development"
      />,
    );

    expect(screen.getByAltText("Photo of Barber A")).toBeInTheDocument();
    expect(screen.queryByText(/DEV PLACEHOLDER: staff photo/)).not.toBeInTheDocument();
  });

  it("never claims a barber has no services when the skills read failed", () => {
    const { rerender } = render(
      <BarbersView
        result={{ status: "ok", data: directoryWith({ barbers: [{ ...barber, skills: null }] }) }}
        nodeEnv="development"
      />,
    );

    expect(screen.getByText(t("barbers.skills.placeholder"))).toBeInTheDocument();

    rerender(
      <BarbersView
        result={{ status: "ok", data: directoryWith({ barbers: [{ ...barber, skills: null }] }) }}
        nodeEnv="production"
      />,
    );

    expect(screen.getByText(t("barbers.skills.unavailable"))).toBeInTheDocument();
  });

  it("shows a placeholder for missing working days instead of inventing hours", () => {
    render(
      <BarbersView
        result={{
          status: "ok",
          data: directoryWith({ barbers: [{ ...barber, workingDays: [] }] }),
        }}
        nodeEnv="development"
      />,
    );

    expect(screen.getByText(t("barbers.workingDays.emptyPlaceholder"))).toBeInTheDocument();
  });

  it("hides an empty skills line in production instead of a bare label", () => {
    const { container } = render(
      <BarbersView
        result={{ status: "ok", data: directoryWith({ barbers: [{ ...barber, skills: [] }] }) }}
        nodeEnv="production"
      />,
    );

    expect(screen.queryByText(t("barbers.skills.label"))).not.toBeInTheDocument();
    expect(screen.queryByText(t("barbers.skills.emptyPlaceholder"))).not.toBeInTheDocument();
    expect(
      [...container.querySelectorAll("dd")].filter((dd) => dd.textContent?.trim() === ""),
    ).toHaveLength(0);
  });

  it("hides an empty working days line in production instead of a bare label", () => {
    render(
      <BarbersView
        result={{
          status: "ok",
          data: directoryWith({ barbers: [{ ...barber, workingDays: [] }] }),
        }}
        nodeEnv="production"
      />,
    );

    expect(screen.queryByText(t("barbers.workingDays.label"))).not.toBeInTheDocument();
    expect(screen.queryByText(t("barbers.workingDays.emptyPlaceholder"))).not.toBeInTheDocument();
  });

  it("lists upcoming closed holidays only", () => {
    const holidays: HolidaySummary[] = [
      { date: "2099-12-25", name: "Christmas", isClosed: true },
      { date: "2099-01-01", name: "Special hours", isClosed: false },
      { date: "2000-01-01", name: "Old closure", isClosed: true },
    ];

    render(
      <BarbersView
        result={{ status: "ok", data: directoryWith({ holidays }) }}
        nodeEnv="development"
        today="2099-06-01"
      />,
    );

    expect(
      screen.getByRole("heading", { level: 2, name: t("barbers.holidays.heading") }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Christmas/)).toBeInTheDocument();
    expect(screen.queryByText(/Special hours/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Old closure/)).not.toBeInTheDocument();
  });

  it("shows the empty state with a call action and no fabricated cards", () => {
    render(
      <BarbersView
        result={{ status: "ok", data: { barbers: [], holidays: [] } }}
        nodeEnv="development"
      />,
    );

    expect(screen.getByRole("heading", { name: t("barbers.emptyTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("site.actions.callShop") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("shows a plain-language error state with a retry action", () => {
    render(<BarbersView result={{ status: "error" }} nodeEnv="development" />);

    expect(screen.getByRole("heading", { name: t("barbers.errorTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("common.retry") })).toHaveAttribute(
      "href",
      "/barbers",
    );
  });
});

describe("Barbers skeleton", () => {
  it("is busy and announces the loading status in text", () => {
    render(<BarbersSkeleton />);

    expect(screen.getByRole("status")).toHaveTextContent(t("barbers.loading"));
    expect(screen.getByLabelText(t("barbers.list.heading"))).toHaveAttribute("aria-busy", "true");
  });
});

describe("barber display helpers", () => {
  it("formats 24-hour times as 12-hour shop times", () => {
    expect(formatTime("09:00")).toBe("9:00 AM");
    expect(formatTime("13:05")).toBe("1:05 PM");
    expect(formatTime("00:00")).toBe("12:00 AM");
    expect(formatTime("12:00")).toBe("12:00 PM");
    expect(formatTime("not-a-time")).toBe("not-a-time");
  });

  it("formats a range with an en dash", () => {
    expect(formatTimeRange({ opensAt: "09:00", closesAt: "18:00" })).toBe("9:00 AM – 6:00 PM");
  });

  it("compresses weekdays into Monday-first runs", () => {
    expect(formatWeekdayRun([1, 2, 3])).toBe("Mon–Wed");
    expect(formatWeekdayRun([0])).toBe("Sun");
    expect(formatWeekdayRun([1, 3, 4, 5, 6, 0])).toBe("Mon, Wed–Sun");
  });

  it("groups days that share the same hours", () => {
    const groups = groupDaysByHours([
      { weekday: 1, ranges: workRanges },
      { weekday: 3, ranges: workRanges },
      { weekday: 6, ranges: [{ opensAt: "10:00", closesAt: "14:00" }] },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]?.weekdays).toEqual([1, 3]);
    expect(groups[1]?.weekdays).toEqual([6]);
  });

  it("parses the shop's closed day and ignores unknown names", () => {
    expect(weekdayFromName("Tuesday")).toBe(2);
    expect(weekdayFromName(" tuesday ")).toBe(2);
    expect(weekdayFromName("")).toBeNull();
    expect(weekdayFromName("Funday")).toBeNull();
  });

  it("keeps only closed holidays from today onward", () => {
    const holidays: HolidaySummary[] = [
      { date: "2026-12-25", name: "Christmas", isClosed: true },
      { date: "2026-12-01", name: "Past", isClosed: true },
      { date: "2026-12-31", name: "Open late", isClosed: false },
    ];

    expect(upcomingClosedHolidays(holidays, "2026-12-10").map((h) => h.name)).toEqual([
      "Christmas",
    ]);
  });

  it("computes today in Asia/Kolkata, not the server timezone", () => {
    // 20:00 UTC is already the next day in India (01:30 IST).
    expect(todayInKolkata(new Date("2026-12-10T20:00:00Z"))).toBe("2026-12-11");
    expect(todayInKolkata(new Date("2026-12-10T10:00:00Z"))).toBe("2026-12-10");
  });
});
