import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AUDIT_ACTOR_FILTERS, type AuditFilters } from "@/lib/admin/audit";
import { t, type MessageKey } from "@/lib/messages";
import type { AuditStaffOption } from "@/lib/server/admin-audit";

const selectClass =
  "min-h-touch w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const ACTOR_LABEL_KEYS = {
  owner: "admin.audit.actorRoles.owner",
  receptionist: "admin.audit.actorRoles.receptionist",
  barber: "admin.audit.actorRoles.barber",
  system: "admin.audit.actorRoles.system",
  customer: "admin.audit.actorRoles.customer",
} as const satisfies Record<(typeof AUDIT_ACTOR_FILTERS)[number], MessageKey>;

/**
 * Audit log filters (docs/UX-JOURNEYS.md §6.7): actor role, one staff member,
 * an action prefix, an entity table and a shop-day range.
 *
 * A plain GET form: every value is parsed and validated on the server, and the
 * browser never decides what a row means.
 */
export function AuditFiltersForm({
  filters,
  staff,
}: {
  filters: AuditFilters;
  staff: readonly AuditStaffOption[];
}) {
  return (
    <form
      method="get"
      action="/admin/audit"
      aria-label={t("admin.audit.filters.label")}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-actor">{t("admin.audit.filters.actor")}</Label>
          <select id="audit-actor" name="actor" defaultValue={filters.actor} className={selectClass}>
            <option value="">{t("admin.audit.filters.actorAll")}</option>
            {AUDIT_ACTOR_FILTERS.map((actor) => (
              <option key={actor} value={actor}>
                {t(ACTOR_LABEL_KEYS[actor])}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-staff">{t("admin.audit.filters.staff")}</Label>
          <select
            id="audit-staff"
            name="staff"
            defaultValue={filters.staffId}
            className={selectClass}
          >
            <option value="">{t("admin.audit.filters.staffAll")}</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.role === null
                  ? member.displayName
                  : t("admin.audit.table.staffName", {
                      name: member.displayName,
                      role: t(`admin.roles.${member.role}`),
                    })}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-action">{t("admin.audit.filters.action")}</Label>
          <Input
            id="audit-action"
            name="action"
            defaultValue={filters.action}
            placeholder={t("admin.audit.filters.actionPlaceholder")}
            aria-describedby="audit-action-hint"
            autoComplete="off"
            spellCheck={false}
          />
          <p id="audit-action-hint" className="text-caption text-muted-foreground">
            {t("admin.audit.filters.actionHint")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-entity">{t("admin.audit.filters.entity")}</Label>
          <Input
            id="audit-entity"
            name="entity"
            defaultValue={filters.entity}
            placeholder={t("admin.audit.filters.entityPlaceholder")}
            aria-describedby="audit-entity-hint"
            autoComplete="off"
            spellCheck={false}
          />
          <p id="audit-entity-hint" className="text-caption text-muted-foreground">
            {t("admin.audit.filters.entityHint")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-from">{t("admin.audit.filters.from")}</Label>
          <Input id="audit-from" name="from" type="date" defaultValue={filters.from} />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-to">{t("admin.audit.filters.to")}</Label>
          <Input id="audit-to" name="to" type="date" defaultValue={filters.to} />
        </div>
      </div>

      <p className="text-caption text-muted-foreground">{t("admin.audit.filters.dateHint")}</p>

      {filters.rangeProblem === "order" ? (
        <p role="status" className="text-caption text-destructive">
          {t("admin.audit.filters.rangeWarning")}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary">
          {t("admin.audit.filters.apply")}
        </Button>
        <Button asChild variant="ghost">
          <a href="/admin/audit">{t("admin.audit.filters.clear")}</a>
        </Button>
      </div>
    </form>
  );
}
