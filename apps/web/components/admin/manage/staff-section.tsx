"use client";

import { useActionState } from "react";

import {
  saveStaffAction,
  saveStaffServicesAction,
} from "@/app/admin/manage-actions";
import { initialManageActionState, type ManageActionState } from "@/app/admin/manage-action-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import type { ManageServiceRow, ManageStaffRow } from "@/lib/data/admin-manage";
import { t } from "@/lib/messages";

import { ManageFeedback, FieldError } from "./manage-feedback";
import { CheckboxInput, Field, ManageFormDialog, Textarea } from "./manage-form";
import { roleLabel } from "./role-label";

/**
 * Staff tab: each person's profile, bookability and the services they perform.
 * Role and account are not editable here - roles are an owner decision made in
 * Settings, and this screen never trusts a client-supplied role.
 */
export function StaffSection({
  staff,
  services,
}: {
  staff: ManageStaffRow[];
  services: ManageServiceRow[];
}) {
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.manage.staff.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.staff.intro")}
        </p>
      </header>

      {staff.length === 0 ? (
        <EmptyState
          title={t("admin.manage.staff.emptyTitle")}
          description={t("admin.manage.staff.emptyDescription")}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {staff.map((member) => (
            <li
              key={member.id}
              className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="font-heading text-h3 text-foreground">{member.displayName}</h2>
                  <p className="text-small text-muted-foreground">
                    {t("admin.manage.staff.role", { role: roleLabel(member.role) })}
                    {member.title ? ` · ${member.title}` : ""}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant={member.isBookable ? "brass" : "muted"}>
                      {member.isBookable
                        ? t("admin.manage.staff.bookable")
                        : t("admin.manage.staff.notBookable")}
                    </Badge>
                    <Badge variant={member.isActive ? "outline" : "muted"}>
                      {member.isActive
                        ? t("admin.manage.common.active")
                        : t("admin.manage.common.inactive")}
                    </Badge>
                    <Badge variant="default">
                      {t("admin.manage.staff.servicesCount", { count: member.serviceIds.length })}
                    </Badge>
                  </div>
                </div>
                <ManageFormDialog
                  triggerLabel={t("admin.manage.common.edit")}
                  triggerAriaLabel={t("admin.manage.staff.editLabel", { name: member.displayName })}
                  title={t("admin.manage.staff.editTitle", { name: member.displayName })}
                  action={saveStaffAction}
                  submitLabel={t("admin.manage.common.save")}
                >
                  {(state) => <StaffFields state={state} member={member} />}
                </ManageFormDialog>
              </div>

              <StaffServicesForm member={member} services={services} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StaffFields({ state, member }: { state: ManageActionState; member: ManageStaffRow }) {
  return (
    <>
      <input type="hidden" name="id" value={member.id} />

      <Field
        id="staff-name"
        label={t("admin.manage.staff.displayName")}
        error={state.fieldErrors?.displayName}
      >
        {(props) => (
          <Input {...props} name="displayName" defaultValue={member.displayName} maxLength={120} required />
        )}
      </Field>

      <Field
        id="staff-title"
        label={t("admin.manage.staff.titleField")}
        hint={t("admin.manage.staff.titleHint")}
        error={state.fieldErrors?.title}
      >
        {(props) => <Input {...props} name="title" defaultValue={member.title ?? ""} maxLength={120} />}
      </Field>

      <Field id="staff-bio" label={t("admin.manage.staff.bio")} error={state.fieldErrors?.bio}>
        {(props) => (
          <Textarea {...props} name="bio" defaultValue={member.bio ?? ""} maxLength={2000} rows={3} />
        )}
      </Field>

      <CheckboxInput
        id="staff-bookable"
        name="isBookable"
        label={t("admin.manage.staff.isBookable")}
        defaultChecked={member.isBookable}
      />
      <CheckboxInput
        id="staff-active"
        name="isActive"
        label={t("admin.manage.staff.isActive")}
        defaultChecked={member.isActive}
      />
    </>
  );
}

function StaffServicesForm({
  member,
  services,
}: {
  member: ManageStaffRow;
  services: ManageServiceRow[];
}) {
  const [state, formAction, pending] = useActionState(
    saveStaffServicesAction,
    initialManageActionState,
  );

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3">
      <input type="hidden" name="staffId" value={member.id} />
      <div className="flex flex-col gap-1">
        <h3 className="text-label font-medium text-foreground">
          {t("admin.manage.staff.servicesTitle")}
        </h3>
        <p className="text-caption text-muted-foreground">
          {t("admin.manage.staff.servicesIntro")}
        </p>
      </div>

      {services.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("admin.manage.staff.servicesEmpty")}</p>
      ) : (
        <div className="grid gap-x-4 sm:grid-cols-2">
          {services.map((service) => (
            <CheckboxInput
              key={service.id}
              id={`staff-${member.id}-service-${service.id}`}
              name="serviceIds"
              label={service.name}
              defaultChecked={member.serviceIds.includes(service.id)}
            />
          ))}
        </div>
      )}

      <ManageFeedback state={state} />
      <FieldError state={state} name="serviceIds" />

      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="self-start"
        disabled={pending || services.length === 0}
      >
        {pending ? t("admin.manage.common.saving") : t("admin.manage.staff.servicesSave")}
      </Button>
    </form>
  );
}
