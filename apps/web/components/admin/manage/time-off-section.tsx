"use client";

import { createTimeOffAction, deleteTimeOffAction } from "@/app/admin/manage-actions";
import type { ManageActionState } from "@/app/admin/manage-action-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import type { ManageStaffRow, ManageTimeOffRow } from "@/lib/data/admin-manage";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";

import { ConfirmActionButton, Field, ManageFormDialog, Select, Textarea } from "./manage-form";

function rangeLabel(startsAt: string, endsAt: string): { from: string; to: string } {
  return {
    from: `${formatDateInZone(startsAt, SHOP_TIME_ZONE)} ${formatTimeInZone(startsAt, SHOP_TIME_ZONE)}`,
    to: `${formatDateInZone(endsAt, SHOP_TIME_ZONE)} ${formatTimeInZone(endsAt, SHOP_TIME_ZONE)}`,
  };
}

/**
 * Time off tab. The row itself is written through the owner's RLS session;
 * after it exists the server service runs A10 (barber absence), whose counts
 * are reported back in the success message. Deleting a row does not re-run A10.
 */
export function TimeOffSection({
  rows,
  staff,
}: {
  rows: ManageTimeOffRow[];
  staff: ManageStaffRow[];
}) {
  const staffById = new Map(staff.map((member) => [member.id, member]));

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-h1 text-foreground sm:text-display">
            {t("admin.manage.timeOff.title")}
          </h1>
          <ManageFormDialog
            triggerLabel={t("admin.manage.timeOff.add")}
            title={t("admin.manage.timeOff.addTitle")}
            description={t("admin.manage.timeOff.note")}
            action={createTimeOffAction}
            submitLabel={t("admin.manage.common.save")}
          >
            {(state) => <TimeOffFields state={state} staff={staff} />}
          </ManageFormDialog>
        </div>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.timeOff.intro")}
        </p>
      </header>

      {rows.length === 0 ? (
        <EmptyState
          title={t("admin.manage.timeOff.emptyTitle")}
          description={t("admin.manage.timeOff.emptyDescription")}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => {
            const range = rangeLabel(row.startsAt, row.endsAt);

            return (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-label text-foreground">
                    {t("admin.manage.timeOff.rowLabel", {
                      name: staffById.get(row.staffId)?.displayName ?? t("admin.manage.hours.unknownStaff"),
                      from: range.from,
                      to: range.to,
                    })}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {row.reason ?? t("admin.manage.timeOff.noReason")}
                  </p>
                </div>
                <ConfirmActionButton
                  action={deleteTimeOffAction}
                  hiddenFields={{ id: row.id }}
                  triggerLabel={t("admin.manage.common.delete")}
                  triggerAriaLabel={`${t("admin.manage.common.delete")}: ${staffById.get(row.staffId)?.displayName ?? t("admin.manage.hours.unknownStaff")} ${range.from}`}
                  title={t("admin.manage.timeOff.deleteTitle")}
                  description={t("admin.manage.timeOff.deleteBody")}
                  confirmLabel={t("admin.manage.common.delete")}
                  destructive
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function TimeOffFields({
  state,
  staff,
}: {
  state: ManageActionState;
  staff: ManageStaffRow[];
}) {
  return (
    <>
      <Field
        id="time-off-staff"
        label={t("admin.manage.timeOff.staff")}
        error={state.fieldErrors?.staffId}
      >
        {(props) => (
          <Select {...props} name="staffId" defaultValue="" required>
            <option value="" disabled>
              {t("admin.manage.timeOff.staffPlaceholder")}
            </option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.displayName}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="time-off-start"
          label={t("admin.manage.timeOff.startsAt")}
          error={state.fieldErrors?.startsAtLocal}
        >
          {(props) => <Input {...props} name="startsAtLocal" type="datetime-local" required />}
        </Field>
        <Field
          id="time-off-end"
          label={t("admin.manage.timeOff.endsAt")}
          error={state.fieldErrors?.endsAtLocal}
        >
          {(props) => <Input {...props} name="endsAtLocal" type="datetime-local" required />}
        </Field>
      </div>

      <Field
        id="time-off-reason"
        label={t("admin.manage.timeOff.reason")}
        hint={t("admin.manage.timeOff.reasonHint")}
        error={state.fieldErrors?.reason}
      >
        {(props) => <Textarea {...props} name="reason" rows={2} maxLength={500} />}
      </Field>
    </>
  );
}
