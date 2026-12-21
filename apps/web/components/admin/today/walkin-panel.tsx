"use client";

import { useActionState } from "react";

import { walkinAction } from "@/app/admin/today-actions";
import { initialTodayActionState } from "@/app/admin/today-action-state";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { WALKIN_TRANSITIONS, type WalkinAction, type WalkinStatus } from "@/lib/admin/today";
import { formatTimeInZone } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/messages";
import type { TodayBarberOption, TodayQueueEntry } from "@/lib/server/admin-today";

import { StatusBadge, ActionFeedback } from "./today-ui";
import { walkinStatusPresentation } from "./status";

const ACTION_LABEL_KEYS: Record<Exclude<WalkinAction, "call_next">, MessageKey> = {
  start: "admin.today.queue.start",
  complete: "admin.today.queue.complete",
  remove: "admin.today.queue.remove",
  no_show: "admin.today.queue.noShow",
};

const ACTION_ORDER: Exclude<WalkinAction, "call_next">[] = [
  "start",
  "complete",
  "no_show",
  "remove",
];

const fieldClass =
  "min-h-touch w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function actionsFor(status: WalkinStatus): Exclude<WalkinAction, "call_next">[] {
  return ACTION_ORDER.filter((action) => WALKIN_TRANSITIONS[action].from.includes(status));
}

/**
 * The desk's walk-in queue: call the next person (the queue engine picks the
 * barber), start, complete, remove or mark a no-show. A barber only gets the
 * read-only list of their own entries.
 */
export function WalkinPanel({
  queue,
  barbers,
  canManage,
  timeZone,
}: {
  queue: TodayQueueEntry[];
  barbers: TodayBarberOption[];
  canManage: boolean;
  timeZone: string;
}) {
  const hasWaiting = queue.some((entry) => entry.status === "waiting");

  return (
    <section
      aria-labelledby="walkin-heading"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="walkin-heading" className="font-heading text-h2 text-foreground">
          {t("admin.today.queue.heading")}
        </h2>
        {canManage && hasWaiting ? <CallNextForm /> : null}
      </div>

      {queue.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("admin.today.queue.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {queue.map((entry) => (
            <li key={entry.id}>
              <WalkinCard
                entry={entry}
                barbers={barbers}
                canManage={canManage}
                timeZone={timeZone}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CallNextForm() {
  const [state, formAction, pending] = useActionState(walkinAction, initialTodayActionState);

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="action" value="call_next" />
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? <Spinner label="" /> : null}
        {t("admin.today.queue.callNext")}
      </Button>
      <ActionFeedback state={state} />
    </form>
  );
}

function WalkinCard({
  entry,
  barbers,
  canManage,
  timeZone,
}: {
  entry: TodayQueueEntry;
  barbers: TodayBarberOption[];
  canManage: boolean;
  timeZone: string;
}) {
  const waitText =
    entry.status === "in_service"
      ? t("admin.today.queue.inService")
      : entry.waitMinutes === null
        ? t("admin.today.queue.waitUnknown")
        : t("admin.today.queue.wait", { minutes: entry.waitMinutes });

  return (
    <article className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-label font-medium text-foreground">
          {t("admin.today.queue.ticket", { ticket: entry.ticket })}
        </p>
        {entry.position === null ? null : (
          <p className="text-small text-muted-foreground">
            {t("admin.today.queue.position", { position: entry.position })}
          </p>
        )}
        <StatusBadge presentation={walkinStatusPresentation(entry.status)} />
      </div>

      <p className="text-body font-medium text-foreground">
        {entry.name ?? t("admin.today.walkinFallback")}{" "}
        <span className="text-small text-muted-foreground">{entry.mobile}</span>
      </p>

      <p className="text-small text-muted-foreground">
        {[
          entry.serviceName,
          waitText,
          t("admin.today.queue.joined", { time: formatTimeInZone(entry.joinedAt, timeZone) }),
        ]
          .filter((part): part is string => part !== null && part.length > 0)
          .join(" · ")}
      </p>

      <p className="text-small text-muted-foreground">
        {entry.staffId === null
          ? t("admin.today.queue.anyBarber")
          : t("admin.today.queue.staff", {
              name: entry.staffName ?? t("admin.today.unknownBarber"),
            })}
      </p>

      {canManage ? <WalkinActions entry={entry} barbers={barbers} /> : null}
    </article>
  );
}

function WalkinActions({
  entry,
  barbers,
}: {
  entry: TodayQueueEntry;
  barbers: TodayBarberOption[];
}) {
  const [state, formAction, pending] = useActionState(walkinAction, initialTodayActionState);
  const actions = actionsFor(entry.status);

  if (actions.length === 0) {
    return null;
  }

  const needsBarber = entry.staffId === null && actions.includes("start");

  return (
    <form
      action={formAction}
      className="flex flex-col gap-2"
      aria-label={t("admin.today.queue.actionsLabel", { ticket: entry.ticket })}
    >
      <input type="hidden" name="entryId" value={entry.id} />

      {needsBarber ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`walkin-staff-${entry.id}`}>{t("admin.today.queue.assignLabel")}</Label>
          <select
            id={`walkin-staff-${entry.id}`}
            name="staffId"
            className={fieldClass}
            aria-describedby={`walkin-staff-hint-${entry.id}`}
            required
          >
            <option value="">{t("admin.today.queue.anyBarber")}</option>
            {barbers.map((barber) => (
              <option key={barber.id} value={barber.id}>
                {barber.displayName}
              </option>
            ))}
          </select>
          <p id={`walkin-staff-hint-${entry.id}`} className="text-caption text-muted-foreground">
            {t("admin.today.queue.assignHint")}
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {actions.map((action) => (
          <Button
            key={action}
            type="submit"
            name="action"
            value={action}
            size="sm"
            variant={action === "remove" || action === "no_show" ? "outline" : "primary"}
            disabled={pending}
            onClick={
              action === "remove" || action === "no_show"
                ? (event) => {
                    const warning =
                      action === "remove"
                        ? t("admin.today.queue.removeWarning")
                        : t("admin.today.queue.noShowWarning");

                    if (!window.confirm(warning)) {
                      event.preventDefault();
                    }
                  }
                : undefined
            }
          >
            {t(ACTION_LABEL_KEYS[action])}
          </Button>
        ))}
        {pending ? <Spinner label="" /> : null}
      </div>

      <ActionFeedback state={state} />
    </form>
  );
}
