import { formatDateInZone, formatDateKey, formatTimeInZone } from "@/lib/datetime";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { AuditDetail } from "@/lib/admin/audit";
import type { AuditActorGroup, AuditEntryView } from "@/lib/server/admin-audit";

const ACTOR_LABEL_KEYS = {
  owner: "admin.audit.actorRoles.owner",
  receptionist: "admin.audit.actorRoles.receptionist",
  barber: "admin.audit.actorRoles.barber",
  system: "admin.audit.actorRoles.system",
  customer: "admin.audit.actorRoles.customer",
  other: "admin.audit.actorRoles.other",
} as const satisfies Record<AuditActorGroup, Parameters<typeof t>[0]>;

const FIELD_LABEL_KEYS = {
  status: "admin.audit.fields.status",
  action: "admin.audit.fields.action",
  amountPaise: "admin.audit.fields.amountPaise",
  pricePaise: "admin.audit.fields.pricePaise",
  depositPaise: "admin.audit.fields.depositPaise",
  rowCount: "admin.audit.fields.rowCount",
  durationMinutes: "admin.audit.fields.durationMinutes",
  offsetMinutes: "admin.audit.fields.offsetMinutes",
  notesLength: "admin.audit.fields.notesLength",
  affected: "admin.audit.fields.affected",
  offered: "admin.audit.fields.offered",
  unresolved: "admin.audit.fields.unresolved",
  ownerAlerts: "admin.audit.fields.ownerAlerts",
  maxRedemptions: "admin.audit.fields.maxRedemptions",
  isActive: "admin.audit.fields.isActive",
  isEnabled: "admin.audit.fields.isEnabled",
  isPublished: "admin.audit.fields.isPublished",
  isBookable: "admin.audit.fields.isBookable",
  consentBookingMessages: "admin.audit.fields.consentBookingMessages",
  day: "admin.audit.fields.day",
  date: "admin.audit.fields.date",
  from: "admin.audit.fields.from",
  to: "admin.audit.fields.to",
  holidayDate: "admin.audit.fields.holidayDate",
  opensAt: "admin.audit.fields.opensAt",
  closesAt: "admin.audit.fields.closesAt",
} as const satisfies Record<AuditDetail["key"], Parameters<typeof t>[0]>;

function actorLabel(group: AuditActorGroup | null): string {
  return group === null ? t("admin.audit.actorRoles.unknown") : t(ACTOR_LABEL_KEYS[group]);
}

/** A safe, typed payload value as text. Never an object or free-form text. */
function detailValue(detail: AuditDetail): string {
  switch (detail.kind) {
    case "money":
      return formatPaise(Number(detail.value));
    case "boolean":
      return detail.value === true ? t("admin.audit.values.yes") : t("admin.audit.values.no");
    case "date":
      return formatDateKey(String(detail.value));
    case "statusTransition":
      return t("admin.audit.values.transition", {
        previous: detail.previous ?? "",
        next: String(detail.value),
      });
    default:
      return String(detail.value);
  }
}

function entityLabel(entry: AuditEntryView): string {
  if (entry.entityTable === null) {
    return t("admin.audit.table.unknownEntity");
  }

  // Only a UUID-shaped id is shown, shortened: a readable row reference that
  // cannot carry a mobile, token or message body.
  const shortId =
    entry.entityId !== null && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(entry.entityId)
      ? entry.entityId.slice(0, 8)
      : null;

  return shortId === null
    ? entry.entityTable
    : t("admin.audit.table.entityRef", { table: entry.entityTable, id: `${shortId}…` });
}

function DetailList({ details }: { details: AuditDetail[] }) {
  if (details.length === 0) {
    return <span className="text-caption text-muted-foreground">{t("admin.audit.table.noDetails")}</span>;
  }

  const first = details[0];

  return (
    <div className="flex flex-col">
      {first === undefined ? null : (
        <p className="text-small text-foreground">
          {t(FIELD_LABEL_KEYS[first.key])}: {detailValue(first)}
        </p>
      )}
      <details className="group">
        <summary className="min-h-touch cursor-pointer list-none rounded-sm py-2 text-small font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {t("admin.audit.table.details")}
        </summary>
        <dl className="grid gap-1.5 pt-1 pb-2">
          {details.map((detail) => (
            <div key={detail.key} className="flex min-w-0 flex-wrap gap-x-2">
              <dt className="text-caption text-muted-foreground">
                {t(FIELD_LABEL_KEYS[detail.key])}
              </dt>
              <dd className="min-w-0 text-caption break-words text-foreground">
                {detailValue(detail)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

/**
 * Audit rows as an accessible table (caption, scoped headers) on desktop and
 * as cards on mobile (docs/UX-JOURNEYS.md §7, admin table rule).
 *
 * Only the curated view is rendered - never the stored before/after JSON.
 */
export function AuditTable({ entries }: { entries: readonly AuditEntryView[] }) {
  return (
    <div className="flex flex-col gap-3">
      <table className="hidden w-full border-collapse text-left md:table">
        <caption className="pb-2 text-left text-caption text-muted-foreground">
          {t("admin.audit.table.caption")}
        </caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="px-2 py-2 text-caption font-semibold text-foreground">
              {t("admin.audit.table.time")}
            </th>
            <th scope="col" className="px-2 py-2 text-caption font-semibold text-foreground">
              {t("admin.audit.table.actor")}
            </th>
            <th scope="col" className="px-2 py-2 text-caption font-semibold text-foreground">
              {t("admin.audit.table.action")}
            </th>
            <th scope="col" className="px-2 py-2 text-caption font-semibold text-foreground">
              {t("admin.audit.table.entity")}
            </th>
            <th scope="col" className="px-2 py-2 text-caption font-semibold text-foreground">
              {t("admin.audit.table.summary")}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id} className="border-b border-border align-top">
              <th scope="row" className="px-2 py-3 text-left font-normal whitespace-nowrap">
                <span className="block text-small text-foreground">
                  {formatTimeInZone(entry.createdAt, SHOP_TIME_ZONE)}
                </span>
                <span className="block text-caption text-muted-foreground">
                  {formatDateInZone(entry.createdAt, SHOP_TIME_ZONE)}
                </span>
              </th>
              <td className="px-2 py-3 text-small text-foreground">
                <span className="block">{actorLabel(entry.actorGroup)}</span>
                {entry.actorStaffName !== null ? (
                  <span className="block text-caption text-muted-foreground">
                    {entry.actorStaffName}
                  </span>
                ) : null}
              </td>
              <td className="px-2 py-3 font-mono text-caption break-words text-foreground">
                {entry.action}
              </td>
              <td className="px-2 py-3 text-caption break-words text-muted-foreground">
                {entityLabel(entry)}
              </td>
              <td className="px-2 py-3 text-small text-foreground">
                <DetailList details={entry.details} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="flex flex-col gap-3 md:hidden" aria-label={t("admin.audit.table.caption")}>
        {entries.map((entry) => (
          <li
            key={entry.id}
            className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-small font-medium text-foreground">
                {actorLabel(entry.actorGroup)}
                {entry.actorStaffName === null ? "" : ` · ${entry.actorStaffName}`}
              </span>
              <span className="text-caption text-muted-foreground">
                {formatDateInZone(entry.createdAt, SHOP_TIME_ZONE)} ·{" "}
                {formatTimeInZone(entry.createdAt, SHOP_TIME_ZONE)}
              </span>
            </div>
            <p className="font-mono text-caption break-words text-foreground">{entry.action}</p>
            <p className="text-caption break-words text-muted-foreground">{entityLabel(entry)}</p>
            <DetailList details={entry.details} />
          </li>
        ))}
      </ul>
    </div>
  );
}
