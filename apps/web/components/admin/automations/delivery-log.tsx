import type { ReactNode } from "react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  automationCodeLabel,
  hasLogFilters,
  LOG_STATUSES,
  type AutomationLogFilters,
} from "@/lib/admin/automations";
import { t } from "@/lib/messages";
import type { DeliveryLogRecord, FailedMessageRecord } from "@/lib/data/admin-automations";

import { channelLabel, logTime, statusLabel } from "./automation-labels";

const selectClass =
  "min-h-touch w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function ruleLabel(
  code: string | null,
  options: readonly { code: string; name: string }[],
): string {
  if (code === null) {
    return t("admin.automations.log.unknownRule");
  }

  const name = options.find((option) => option.code === code)?.name;

  return name === undefined ? automationCodeLabel(code) : `${automationCodeLabel(code)} · ${name}`;
}

function statusVariant(status: string): "brass" | "oxblood" | "muted" | "outline" {
  switch (status) {
    case "sent":
      return "brass";
    case "failed":
      return "oxblood";
    case "skipped":
      return "muted";
    default:
      return "outline";
  }
}

function LogField({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted-foreground">{term}</dt>
      <dd className="text-small break-words text-foreground">{children}</dd>
    </div>
  );
}

/**
 * Delivery and failure log (docs/UX-JOURNEYS.md §6.4): recent delivery
 * events and failed/dead-lettered outbox rows, filtered by rule, status and
 * shop-local dates.
 *
 * Every recipient arrives masked from the data layer; message bodies and
 * payloads are never read. Status is written as text in a badge, so colour is
 * never the only signal.
 */
export function DeliveryLog({
  log,
  failed,
  filters,
  ruleOptions,
  timeZone,
  logLimit,
}: {
  log: DeliveryLogRecord[];
  failed: FailedMessageRecord[];
  filters: AutomationLogFilters;
  ruleOptions: readonly { code: string; name: string }[];
  timeZone: string;
  logLimit: number;
}) {
  const filtered = hasLogFilters(filters);

  return (
    <section id="delivery-log" aria-labelledby="delivery-log-title" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 id="delivery-log-title" className="font-heading text-h2 text-foreground">
          {t("admin.automations.log.title")}
        </h2>
        <p className="text-small text-muted-foreground">{t("admin.automations.log.intro")}</p>
      </header>

      <form
        method="get"
        action="/admin/automations#delivery-log"
        aria-label={t("admin.automations.log.filterLabel")}
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="log-rule">{t("admin.automations.log.rule")}</Label>
            <select
              id="log-rule"
              name="logRule"
              defaultValue={filters.rule}
              className={selectClass}
            >
              <option value="">{t("admin.automations.log.ruleAll")}</option>
              {ruleOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {automationCodeLabel(option.code)} · {option.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="log-status">{t("admin.automations.log.status")}</Label>
            <select
              id="log-status"
              name="logStatus"
              defaultValue={filters.status}
              className={selectClass}
            >
              <option value="">{t("admin.automations.log.statusAll")}</option>
              {LOG_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="log-from">{t("admin.automations.log.from")}</Label>
            <Input id="log-from" name="logFrom" type="date" defaultValue={filters.from} />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="log-to">{t("admin.automations.log.to")}</Label>
            <Input id="log-to" name="logTo" type="date" defaultValue={filters.to} />
          </div>
        </div>

        <p className="text-caption text-muted-foreground">{t("admin.automations.log.dateHint")}</p>
        {filters.from !== "" && filters.to !== "" && filters.from > filters.to ? (
          <p className="text-caption text-destructive">{t("admin.automations.log.rangeWarning")}</p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary">
            {t("admin.automations.log.apply")}
          </Button>
          <Button asChild variant="ghost">
            <Link href="/admin/automations#delivery-log">{t("admin.automations.log.clear")}</Link>
          </Button>
        </div>
      </form>

      {log.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted px-4 py-6 text-center text-small text-muted-foreground">
          {filtered ? t("admin.automations.log.emptyFiltered") : t("admin.automations.log.empty")}
        </p>
      ) : (
        <>
          <p role="status" className="text-caption text-muted-foreground">
            {t("admin.automations.log.showingLimit", { limit: logLimit })}
          </p>
          <ul className="flex flex-col gap-3">
            {log.map((event) => (
              <li
                key={event.id}
                className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-label break-words text-foreground">
                    {ruleLabel(event.ruleCode, ruleOptions)}
                  </h3>
                  <Badge variant={statusVariant(event.status)}>{statusLabel(event.status)}</Badge>
                </div>
                <dl className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                  <LogField term={t("admin.automations.log.columnTime")}>
                    {logTime(event.occurredAt, timeZone)}
                  </LogField>
                  <LogField term={t("admin.automations.log.columnChannel")}>
                    {event.channel === null
                      ? t("admin.automations.log.channels.other")
                      : channelLabel(event.channel)}
                  </LogField>
                  <LogField term={t("admin.automations.log.columnRecipient")}>
                    {event.recipientMasked ?? t("admin.automations.log.noRecipient")}
                  </LogField>
                  <LogField term={t("admin.automations.log.columnReason")}>
                    {event.errorCode ?? t("admin.automations.log.noReason")}
                  </LogField>
                  {event.attempt === null ? null : (
                    <LogField term={t("admin.automations.log.attempt")}>{event.attempt}</LogField>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}

      <section aria-labelledby="failed-messages-title" className="flex flex-col gap-3 pt-2">
        <header className="flex flex-col gap-1">
          <h3 id="failed-messages-title" className="font-heading text-h3 text-foreground">
            {t("admin.automations.log.failedTitle")}
          </h3>
          <p className="text-small text-muted-foreground">
            {t("admin.automations.log.failedIntro")}
          </p>
        </header>

        {failed.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border bg-muted px-4 py-6 text-center text-small text-muted-foreground">
            {filtered
              ? t("admin.automations.log.failedEmptyFiltered")
              : t("admin.automations.log.failedEmpty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {failed.map((message) => (
              <li
                key={message.id}
                className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-label break-words text-foreground">
                    {ruleLabel(message.ruleCode, ruleOptions)}
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="oxblood">{t("admin.automations.log.failedBadge")}</Badge>
                    {message.deadLettered ? (
                      <Badge variant="outline">{t("admin.automations.log.deadLettered")}</Badge>
                    ) : null}
                  </div>
                </div>
                <dl className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                  <LogField term={t("admin.automations.log.columnTime")}>
                    {logTime(message.updatedAt, timeZone)}
                  </LogField>
                  <LogField term={t("admin.automations.log.columnChannel")}>
                    {channelLabel(message.channel)}
                  </LogField>
                  <LogField term={t("admin.automations.log.columnRecipient")}>
                    {message.recipientMasked}
                  </LogField>
                  <LogField term={t("admin.automations.log.columnReason")}>
                    {message.lastErrorCode ?? t("admin.automations.log.noReason")}
                  </LogField>
                  <LogField term={t("admin.automations.log.columnStatus")}>
                    {t("admin.automations.log.attempts", {
                      attempts: message.attempts,
                      max: message.maxAttempts,
                    })}
                  </LogField>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
