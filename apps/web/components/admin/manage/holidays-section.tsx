"use client";

import { useState } from "react";

import { createHolidayAction, deleteHolidayAction } from "@/app/admin/manage-actions";
import type { ManageActionState } from "@/app/admin/manage-action-state";
import { Badge } from "@/components/ui/badge";
import { CheckboxField } from "@/components/ui/checkbox-field";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import type { ManageHolidayRow } from "@/lib/data/admin-manage";
import { formatDateKey } from "@/lib/datetime";
import { t } from "@/lib/messages";

import { ConfirmActionButton, Field, ManageFormDialog } from "./manage-form";

/**
 * Holidays tab: whole-day closures or special hours on one date. A closed day
 * is `is_closed` with null times (the database's holidays_hours check); a
 * special-hours row needs both times and opening before closing.
 */
export function HolidaysSection({ rows }: { rows: ManageHolidayRow[] }) {
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-h1 text-foreground sm:text-display">
            {t("admin.manage.holidays.title")}
          </h1>
          <ManageFormDialog
            triggerLabel={t("admin.manage.holidays.add")}
            title={t("admin.manage.holidays.addTitle")}
            action={createHolidayAction}
            submitLabel={t("admin.manage.common.save")}
          >
            {(state) => <HolidayFields state={state} />}
          </ManageFormDialog>
        </div>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.holidays.intro")}
        </p>
        <p className="text-caption text-muted-foreground">
          {t("admin.manage.holidays.note")}
        </p>
      </header>

      {rows.length === 0 ? (
        <EmptyState
          title={t("admin.manage.holidays.emptyTitle")}
          description={t("admin.manage.holidays.emptyDescription")}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-label text-foreground">
                  {t("admin.manage.holidays.rowLabel", {
                    name: row.name,
                    date: formatDateKey(row.holidayDate),
                  })}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={row.isClosed ? "oxblood" : "brass"}>
                    {row.isClosed
                      ? t("admin.manage.holidays.closedBadge")
                      : t("admin.manage.holidays.specialBadge")}
                  </Badge>
                  {!row.isClosed && row.opensAt !== null && row.closesAt !== null ? (
                    <span className="text-small text-muted-foreground">
                      {row.opensAt}–{row.closesAt}
                    </span>
                  ) : null}
                </div>
              </div>
              <ConfirmActionButton
                action={deleteHolidayAction}
                hiddenFields={{ id: row.id }}
                triggerLabel={t("admin.manage.common.delete")}
                triggerAriaLabel={`${t("admin.manage.common.delete")}: ${row.name}`}
                title={t("admin.manage.holidays.deleteTitle")}
                description={t("admin.manage.holidays.deleteBody")}
                confirmLabel={t("admin.manage.common.delete")}
                destructive
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HolidayFields({ state }: { state: ManageActionState }) {
  const [isClosed, setIsClosed] = useState(true);

  return (
    <>
      <Field
        id="holiday-date"
        label={t("admin.manage.holidays.date")}
        error={state.fieldErrors?.holidayDate}
      >
        {(props) => <Input {...props} name="holidayDate" type="date" required />}
      </Field>

      <Field id="holiday-name" label={t("admin.manage.holidays.name")} error={state.fieldErrors?.name}>
        {(props) => <Input {...props} name="name" maxLength={120} required />}
      </Field>

      <CheckboxField
        id="holiday-closed"
        name="isClosed"
        label={t("admin.manage.holidays.isClosed")}
        checked={isClosed}
        onChange={(event) => setIsClosed(event.target.checked)}
      />

      {!isClosed ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="holiday-opens"
            label={t("admin.manage.holidays.opensAt")}
            error={state.fieldErrors?.opensAt}
          >
            {(props) => <Input {...props} name="opensAt" type="time" required />}
          </Field>
          <Field
            id="holiday-closes"
            label={t("admin.manage.holidays.closesAt")}
            error={state.fieldErrors?.closesAt}
          >
            {(props) => <Input {...props} name="closesAt" type="time" required />}
          </Field>
        </div>
      ) : null}
    </>
  );
}
