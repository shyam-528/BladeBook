"use client";
import { NextOpening } from "@/components/booking/next-opening";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";

import { barberInitials } from "@/components/home/barbers";
import { DevPlaceholder } from "@/components/dev-placeholder";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type BarberDirectory,
  type BarberProfile,
  type BarberSkill,
  type HolidaySummary,
  type WorkingDay,
  type WorkingHoursRange,
} from "@/lib/data/staff";
import type { DataResult } from "@/lib/data/catalogue";
import { useCatalogueLabel, useT, useLanguage } from "@/lib/messages/customer";
import { t as english } from "@/lib/messages";
import { shop } from "@/lib/shop";

/**
 * Barbers page content (docs/SPEC.md §9: photo, skills, working days, next
 * free slot). The public profile is server-rendered. NextOpening reads the
 * current slot for the chosen skill and barber from the availability API.
 */

const WEEKDAY_KEYS = [
  "common.weekdays.sun",
  "common.weekdays.mon",
  "common.weekdays.tue",
  "common.weekdays.wed",
  "common.weekdays.thu",
  "common.weekdays.fri",
  "common.weekdays.sat",
] as const;

/** Full English weekday names, used only to parse the shop fact "Tuesday". */
const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

/** Monday-first index, so lists read "Mon, Wed-Sun". */
function weekdayOrderIndex(weekday: number): number {
  return (weekday + 6) % 7;
}

function weekdayShortLabel(weekday: number, t: typeof english = english): string {
  const key = WEEKDAY_KEYS[weekday];

  return key ? t(key) : "";
}

/** 0-6 for a weekday name such as "Tuesday"; null when the shop fact is blank or unknown. */
export function weekdayFromName(name: string): number | null {
  const index = WEEKDAY_NAMES.indexOf(name.trim().toLowerCase() as (typeof WEEKDAY_NAMES)[number]);

  return index === -1 ? null : index;
}

/** "09:00" -> "9:00 AM"; invalid input is returned unchanged, never guessed. */
export function formatTime(value: string, t: typeof english = english): string {
  const [hoursPart = "", minutesPart = ""] = value.split(":");
  const hours = Number.parseInt(hoursPart, 10);
  const minutes = Number.parseInt(minutesPart, 10);

  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return value;
  }

  const period = hours >= 12 ? t("common.time.pm") : t("common.time.am");
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;

  return `${displayHour}:${String(minutes).padStart(2, "0")} ${period}`;
}

export function formatTimeRange(range: WorkingHoursRange, t: typeof english = english): string {
  return `${formatTime(range.opensAt, t)} – ${formatTime(range.closesAt, t)}`;
}

/** Compresses weekdays into Monday-first runs: [1,3,4,5,6,0] -> "Mon, Wed–Sun". */
export function formatWeekdayRun(weekdays: number[], t: typeof english = english): string {
  const ordered = [...new Set(weekdays)].sort(
    (a, b) => weekdayOrderIndex(a) - weekdayOrderIndex(b),
  );
  const runs: { start: number; end: number }[] = [];

  for (const weekday of ordered) {
    const previous = runs[runs.length - 1];

    if (previous && weekdayOrderIndex(weekday) === weekdayOrderIndex(previous.end) + 1) {
      previous.end = weekday;
    } else {
      runs.push({ start: weekday, end: weekday });
    }
  }

  return runs
    .map((run) =>
      run.start === run.end
        ? weekdayShortLabel(run.start, t)
        : `${weekdayShortLabel(run.start, t)}–${weekdayShortLabel(run.end, t)}`,
    )
    .join(", ");
}

export type WorkingDaysGroup = {
  weekdays: number[];
  ranges: WorkingHoursRange[];
};

/** Groups days that share the same hours, so one line covers "Mon, Wed–Sun". */
export function groupDaysByHours(days: WorkingDay[]): WorkingDaysGroup[] {
  const groups = new Map<string, WorkingDaysGroup>();

  for (const day of days) {
    if (day.ranges.length === 0) {
      continue;
    }

    const key = day.ranges.map((range) => `${range.opensAt}-${range.closesAt}`).join("|");
    const group = groups.get(key);

    if (group) {
      group.weekdays.push(day.weekday);
    } else {
      groups.set(key, { weekdays: [day.weekday], ranges: day.ranges });
    }
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      weekdays: [...group.weekdays].sort((a, b) => weekdayOrderIndex(a) - weekdayOrderIndex(b)),
    }))
    .sort((a, b) => weekdayOrderIndex(a.weekdays[0] ?? 0) - weekdayOrderIndex(b.weekdays[0] ?? 0));
}

/** Today's date in the shop timezone as "YYYY-MM-DD" (holidays are date-only). */
export function todayInKolkata(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";

  return `${value("year")}-${value("month")}-${value("day")}`;
}

/** Closed holidays from today onward, earliest first. */
export function upcomingClosedHolidays(
  holidays: HolidaySummary[],
  today: string,
): HolidaySummary[] {
  return holidays
    .filter((holiday) => holiday.isClosed && holiday.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** "2026-12-25" -> "25 Dec"; the raw value is shown if it cannot be parsed. */
export function formatHolidayDate(date: string, language: "en" | "ta" = "en"): string {
  const parsed = new Date(`${date}T00:00:00Z`);

  if (Number.isNaN(parsed.getTime())) {
    return date;
  }

  return new Intl.DateTimeFormat(language === "ta" ? "ta-IN" : "en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(parsed);
}

export type BarbersViewProps = {
  result: DataResult<BarberDirectory>;
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
  /** ISO date in Asia/Kolkata; injectable so holiday tests are deterministic. */
  today?: string;
};

export function BarbersView({ result, nodeEnv, today = todayInKolkata() }: BarbersViewProps) {
  const t = useT();
  if (result.status === "error") {
    return (
      <ErrorState
        title={t("barbers.errorTitle")}
        description={t("barbers.errorDescription")}
        action={
          <Button asChild variant="outline" size="sm">
            {/* Same route: a navigation re-runs the server read. */}
            <Link href="/barbers">{t("common.retry")}</Link>
          </Button>
        }
      />
    );
  }

  if (result.data.barbers.length === 0) {
    return (
      <EmptyState
        title={t("barbers.emptyTitle")}
        description={t("barbers.emptyDescription")}
        action={
          <Button asChild variant="outline" size="sm">
            <a href={shop.phoneHref}>{t("site.actions.callShop")}</a>
          </Button>
        }
      />
    );
  }

  return (
    <section aria-label={t("barbers.list.heading")} className="flex flex-col gap-8">
      <UpcomingClosures holidays={result.data.holidays} today={today} />
      <ul className="grid gap-6 lg:grid-cols-2">
        {result.data.barbers.map((barber) => (
          <li key={barber.id}>
            <BarberCard barber={barber} nodeEnv={nodeEnv} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function UpcomingClosures({
  holidays,
  today,
}: {
  holidays: HolidaySummary[] | null;
  today: string;
}) {
  const t = useT();
  const language = useLanguage();
  if (holidays === null) {
    return null;
  }

  const upcoming = upcomingClosedHolidays(holidays, today);

  if (upcoming.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="barbers-closures-heading"
      className="flex flex-col gap-2 rounded-lg border border-border bg-muted px-4 py-4 sm:px-6"
    >
      <h2 id="barbers-closures-heading" className="font-heading text-h3 text-foreground">
        {t("barbers.holidays.heading")}
      </h2>
      <ul className="flex flex-col gap-1">
        {upcoming.map((holiday) => (
          <li key={holiday.date} className="text-small text-muted-foreground">
            <span className="font-medium text-foreground">
              {formatHolidayDate(holiday.date, language)}
            </span>{" "}
            · {holiday.name}
          </li>
        ))}
      </ul>
    </section>
  );
}

function BarberCard({ barber, nodeEnv }: { barber: BarberProfile; nodeEnv: string | undefined }) {
  const t = useT();
  const [skillId, setSkillId] = useState("");
  const skill = barber.skills?.find((entry) => entry.id === skillId) ?? barber.skills?.[0];
  const catalogueLabel = useCatalogueLabel();
  return (
    <Card className="salon-card h-full gap-5 p-5 sm:p-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <BarberPhoto barber={barber} />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="font-heading text-2xl text-foreground">{barber.displayName}</h2>
          {barber.title ? (
            <p className="text-small text-muted-foreground">{catalogueLabel(barber.title)}</p>
          ) : null}
        </div>
      </div>

      {barber.bio ? (
        <p className="max-w-prose text-small text-muted-foreground">{barber.bio}</p>
      ) : null}

      <dl className="flex flex-col gap-4 border-t pt-4">
        <BarberSkills skills={barber.skills} nodeEnv={nodeEnv} />
        <BarberWorkingDays workingDays={barber.workingDays} nodeEnv={nodeEnv} />
        <div className="flex flex-col gap-1">
          <dt className="text-label font-medium text-foreground">{t("barbers.nextFree.label")}</dt>
          <dd className="flex flex-col gap-1 text-small text-muted-foreground">
            {skill ? (
              <>
                {barber.skills && barber.skills.length > 1 ? (
                  <select
                    aria-label={t("barbers.skills.label") + " · " + barber.displayName}
                    value={skill.id}
                    onChange={(e) => setSkillId(e.target.value)}
                    className="mb-1 min-h-touch max-w-full rounded-md border bg-background px-3 text-foreground"
                  >
                    {barber.skills.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {catalogueLabel(entry.name)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{catalogueLabel(skill.name)}</span>
                )}
                <NextOpening serviceId={skill.id} staffId={barber.id} />
              </>
            ) : (
              t(barber.skills === null ? "selection.failed" : "selection.none")
            )}
          </dd>
        </div>
      </dl>

      <div>
        <Button asChild size="sm" variant="secondary">
          <Link
            href={
              "/book?" +
              new URLSearchParams({ ...(skill ? { service: skill.id } : {}), staff: barber.id })
            }
          >
            {t("barbers.bookWith", { name: barber.displayName })}
          </Link>
        </Button>
      </div>
    </Card>
  );
}

/** Use initials until the shop supplies a real photo. */
function BarberPhoto({ barber }: { barber: BarberProfile }) {
  const t = useT();
  if (barber.photoUrl) {
    return (
      <Image
        src={barber.photoUrl}
        alt={t("barbers.photoAlt", { name: barber.displayName })}
        width={80}
        height={80}
        className="size-16 shrink-0 rounded-full object-cover sm:size-20"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="flex size-16 shrink-0 items-center justify-center rounded-full bg-ink font-heading text-h3 text-cream sm:size-20"
    >
      {barberInitials(barber.displayName)}
    </div>
  );
}

function BarberSkills({
  skills,
  nodeEnv,
}: {
  skills: BarberSkill[] | null;
  nodeEnv: string | undefined;
}) {
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  // An empty list has no value to show, and the placeholder is null in
  // production; hide the whole line (label included) until configured
  // (docs/UX-JOURNEYS.md §8.2). A failed read (null) keeps its note.
  if (skills !== null && skills.length === 0 && nodeEnv === "production") {
    return null;
  }

  return (
    <div className="flex flex-col gap-1">
      <dt className="text-label font-medium text-foreground">{t("barbers.skills.label")}</dt>
      <dd className="text-small text-muted-foreground">
        {skills === null ? (
          <>
            <DevPlaceholder label={t("barbers.skills.placeholder")} nodeEnv={nodeEnv} />
            {nodeEnv === "production" ? <p>{t("barbers.skills.unavailable")}</p> : null}
          </>
        ) : skills.length === 0 ? (
          <DevPlaceholder label={t("barbers.skills.emptyPlaceholder")} nodeEnv={nodeEnv} />
        ) : (
          skills.map((skill) => catalogueLabel(skill.name)).join(" · ")
        )}
      </dd>
    </div>
  );
}

function BarberWorkingDays({
  workingDays,
  nodeEnv,
}: {
  workingDays: WorkingDay[] | null;
  nodeEnv: string | undefined;
}) {
  const t = useT();

  // Same rule as skills: nothing to show means no label and no empty value in
  // production (docs/UX-JOURNEYS.md §8.2).
  if (workingDays !== null && workingDays.length === 0 && nodeEnv === "production") {
    return null;
  }

  // The shop is closed one day a week, so a barber's hours that day are not
  // real working days. The fact comes from docs/SHOP.md via lib/shop.
  const closedWeekday = weekdayFromName(shop.closedDay);
  const openDays =
    workingDays === null ? [] : workingDays.filter((day) => day.weekday !== closedWeekday);
  const groups = groupDaysByHours(openDays);

  return (
    <div className="flex flex-col gap-1">
      <dt className="text-label font-medium text-foreground">{t("barbers.workingDays.label")}</dt>
      <dd className="flex flex-col gap-1 text-small text-muted-foreground">
        {workingDays === null ? (
          <>
            <DevPlaceholder label={t("barbers.workingDays.placeholder")} nodeEnv={nodeEnv} />
            {nodeEnv === "production" ? <p>{t("barbers.workingDays.unavailable")}</p> : null}
          </>
        ) : workingDays.length === 0 ? (
          <DevPlaceholder label={t("barbers.workingDays.emptyPlaceholder")} nodeEnv={nodeEnv} />
        ) : (
          <>
            {groups.map((group) => (
              <p key={group.ranges.map((range) => `${range.opensAt}-${range.closesAt}`).join("|")}>
                <span className="font-medium text-foreground">
                  {formatWeekdayRun(group.weekdays, t)}
                </span>{" "}
                · {group.ranges.map((range) => formatTimeRange(range, t)).join(", ")}
              </p>
            ))}
            <p>{t("barbers.workingDays.closedDayNote")}</p>
          </>
        )}
      </dd>
    </div>
  );
}

/** Loading fallback: cards shaped like the real ones, with a text status. */
export function BarbersSkeleton() {
  const t = useT();
  return (
    <section
      aria-busy="true"
      aria-label={t("barbers.list.heading")}
      className="flex flex-col gap-6"
    >
      <p role="status" className="sr-only">
        {t("barbers.loading")}
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        {[0, 1].map((card) => (
          <div
            key={card}
            className="flex flex-col gap-4 rounded-lg border border-border px-4 py-5 sm:px-6"
          >
            <div className="flex items-center gap-4">
              <Skeleton className="size-16 shrink-0 rounded-full" />
              <div className="flex flex-col gap-2">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-20" />
              </div>
            </div>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ))}
      </div>
    </section>
  );
}
