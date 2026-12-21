"use client";

import {
  createWorkingHoursAction,
  deleteWorkingHoursAction,
  setWorkingHoursActiveAction,
} from "@/app/admin/manage-actions";
import type { ManageActionState } from "@/app/admin/manage-action-state";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import {
  WEEKDAY_ORDER,
  WEEKLY_OFF_WEEKDAY,
  weekdayLabelKey,
} from "@/lib/admin/manage";
import type { ManageStaffRow, ManageWorkingHoursRow } from "@/lib/data/admin-manage";
import { t } from "@/lib/messages";

import {
  ConfirmActionButton,
  Field,
  ManageFormDialog,
  Select,
} from "./manage-form";
import { roleLabel } from "./role-label";

/**
 * Hours tab: weekly opening hours for the shop (staff_id null) and for each
 * barber, as independent rows - split shifts are separate rows.
 *
 * Tuesday is the shop's weekly off, but the rows are the source of truth: a day
 * is open only when it has an active row, so Tuesday stays closed while no
 * Tuesday row exists and opens if the owner adds one.
 */
export function HoursSection({
  rows,
  staff,
}: {
  rows: ManageWorkingHoursRow[];
  staff: ManageStaffRow[];
}) {
  const staffById = new Map(staff.map((member) => [member.id, member]));

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-h1 text-foreground sm:text-display">
            {t("admin.manage.hours.title")}
          </h1>
          <ManageFormDialog
            triggerLabel={t("admin.manage.hours.add")}
            title={t("admin.manage.hours.addTitle")}
            action={createWorkingHoursAction}
            submitLabel={t("admin.manage.common.save")}
          >
            {(state) => <HoursFields state={state} staff={staff} />}
          </ManageFormDialog>
        </div>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.hours.intro")}
        </p>
        <p className="rounded-lg border border-brass/60 bg-accent px-3 py-2 text-small text-foreground">
          {t("admin.manage.hours.tuesdayNote")}
        </p>
      </header>

      {rows.length === 0 ? (
        <EmptyState
          title={t("admin.manage.hours.emptyTitle")}
          description={t("admin.manage.hours.emptyDescription")}
        />
      ) : (
        <div className="flex flex-col gap-6">
          {WEEKDAY_ORDER.map((weekday) => {
            const dayRows = rows.filter((row) => row.weekday === weekday);

            return (
              <section key={weekday} className="flex flex-col gap-2">
                <h2 className="font-heading text-h3 text-foreground">
                  {t(weekdayLabelKey(weekday))}
                  {weekday === WEEKLY_OFF_WEEKDAY ? (
                    <span className="ml-2 text-caption font-normal text-muted-foreground">
                      {t("admin.manage.hours.weeklyOff")}
                    </span>
                  ) : null}
                </h2>

                {dayRows.length === 0 ? (
                  <p className="text-small text-muted-foreground">
                    {t("admin.manage.hours.closedDay")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {dayRows.map((row) => {
                      const member = row.staffId === null ? null : staffById.get(row.staffId);
                      const who =
                        row.staffId === null
                          ? t("admin.manage.common.shopWide")
                          : (member?.displayName ?? t("admin.manage.hours.unknownStaff"));
                      const rowContext = `${t(weekdayLabelKey(row.weekday))} ${row.opensAt}-${row.closesAt}`;

                      return (
                        <li
                          key={row.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
                        >
                          <div className="flex min-w-0 flex-col gap-1">
                            <p className="text-label text-foreground">
                              {row.opensAt}–{row.closesAt}
                            </p>
                            <p className="text-caption text-muted-foreground">{who}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={row.isActive ? "brass" : "muted"}>
                              {row.isActive
                                ? t("admin.manage.common.active")
                                : t("admin.manage.common.inactive")}
                            </Badge>
                            <ConfirmActionButton
                              action={setWorkingHoursActiveAction}
                              hiddenFields={{
                                id: row.id,
                                isActive: row.isActive ? "false" : "true",
                              }}
                              triggerLabel={
                                row.isActive
                                  ? t("admin.manage.common.deactivate")
                                  : t("admin.manage.common.activate")
                              }
                              triggerAriaLabel={`${
                                row.isActive
                                  ? t("admin.manage.common.deactivate")
                                  : t("admin.manage.common.activate")
                              }: ${rowContext}`}
                              title={
                                row.isActive
                                  ? t("admin.manage.hours.deactivateTitle")
                                  : t("admin.manage.common.confirmTitle")
                              }
                              description={t("admin.manage.common.confirmToggleBody")}
                              confirmLabel={
                                row.isActive
                                  ? t("admin.manage.common.deactivate")
                                  : t("admin.manage.common.activate")
                              }
                              destructive={row.isActive}
                            />
                            <ConfirmActionButton
                              action={deleteWorkingHoursAction}
                              hiddenFields={{ id: row.id }}
                              triggerLabel={t("admin.manage.common.delete")}
                              triggerAriaLabel={`${t("admin.manage.common.delete")}: ${rowContext}`}
                              title={t("admin.manage.hours.deleteTitle")}
                              description={t("admin.manage.hours.deleteBody")}
                              confirmLabel={t("admin.manage.common.delete")}
                              destructive
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

function HoursFields({
  state,
  staff,
}: {
  state: ManageActionState;
  staff: ManageStaffRow[];
}) {
  return (
    <>
      <Field
        id="hours-staff"
        label={t("admin.manage.hours.staff")}
        error={state.fieldErrors?.staffId}
      >
        {(props) => (
          <Select {...props} name="staffId" defaultValue="">
            <option value="">{t("admin.manage.common.shopWide")}</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {t("admin.manage.hours.staffOption", {
                  name: member.displayName,
                  role: roleLabel(member.role),
                })}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field
        id="hours-weekday"
        label={t("admin.manage.hours.weekday")}
        error={state.fieldErrors?.weekday}
      >
        {(props) => (
          <Select {...props} name="weekday" defaultValue="1">
            {WEEKDAY_ORDER.map((weekday) => (
              <option key={weekday} value={weekday}>
                {t(weekdayLabelKey(weekday))}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="hours-opens"
          label={t("admin.manage.hours.opensAt")}
          error={state.fieldErrors?.opensAt}
        >
          {(props) => <Input {...props} name="opensAt" type="time" defaultValue="09:00" required />}
        </Field>
        <Field
          id="hours-closes"
          label={t("admin.manage.hours.closesAt")}
          error={state.fieldErrors?.closesAt}
        >
          {(props) => <Input {...props} name="closesAt" type="time" defaultValue="18:00" required />}
        </Field>
      </div>
    </>
  );
}
