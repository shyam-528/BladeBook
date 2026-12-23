import { ruleCodeFromDedupeKey } from "@/lib/automation/keys";
import type { SystemHealth } from "@/lib/data/system-health";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { DEFAULT_TIME_ZONE } from "@/lib/domain/slots";
import { t } from "@/lib/messages";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

/**
 * A26's dashboard surface (Phase 7 T4): the recent dead-lettered outbox rows
 * and failed webhooks the owner can act on. Server component, plain list
 * markup for screen readers; it never shows a green "backup" state that does
 * not exist yet.
 */

function when(instant: string): string {
  const date = formatDateInZone(instant, DEFAULT_TIME_ZONE);
  const time = formatTimeInZone(instant, DEFAULT_TIME_ZONE);

  return `${date} ${time}`.trim();
}

export function SystemHealthCard({ health }: { health: SystemHealth | null }) {
  const headingId = "system-health-heading";
  const failures =
    health === null
      ? []
      : [
          ...health.outbox.map((row) => ({
            id: `outbox-${row.id}`,
            kind: t("admin.today.systemHealth.message"),
            label: ruleCodeFromDedupeKey(row.dedupeKey) ?? t("admin.today.systemHealth.unknownSource"),
            error: row.lastError ?? t("admin.today.systemHealth.noError"),
            at: row.failedAt,
          })),
          ...health.webhooks.map((row) => ({
            id: `webhook-${row.id}`,
            kind: t("admin.today.systemHealth.webhook"),
            label: `${row.provider} ${row.eventType ?? ""}`.trim(),
            error: row.error ?? t("admin.today.systemHealth.noError"),
            at: row.receivedAt,
          })),
        ].sort((left, right) => right.at.localeCompare(left.at));

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader>
        <h2 id={headingId} className="font-heading text-h3 leading-tight">
          {t("admin.today.systemHealth.heading")}
        </h2>
        <p className="text-small text-muted-foreground">
          {t("admin.today.systemHealth.intro")}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {health === null ? (
          <p className="text-small text-muted-foreground" role="status">
            {t("admin.today.systemHealth.unavailable")}
          </p>
        ) : failures.length === 0 ? (
          <p className="text-small text-muted-foreground" role="status">
            {t("admin.today.systemHealth.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {failures.map((failure) => (
              <li key={failure.id} className="rounded-md border border-border px-3 py-2 text-small">
                <p className="font-medium text-foreground">
                  {failure.kind}: {failure.label}
                </p>
                <p className="text-muted-foreground">{failure.error}</p>
                <p className="text-muted-foreground">
                  {t("admin.today.systemHealth.at", { time: when(failure.at) })}
                </p>
              </li>
            ))}
          </ul>
        )}
        <p className="text-small text-muted-foreground">
          {t("admin.today.systemHealth.backup")}
        </p>
      </CardContent>
    </Card>
  );
}
