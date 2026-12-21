"use client";

import { saveServiceAction, setServiceActiveAction } from "@/app/admin/manage-actions";
import type { ManageActionState } from "@/app/admin/manage-action-state";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import type { ManageServiceRow } from "@/lib/data/admin-manage";
import { formatRupeesInput } from "@/lib/admin/manage";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";

import {
  CheckboxInput,
  ConfirmActionButton,
  Field,
  ManageFormDialog,
  Textarea,
} from "./manage-form";

/**
 * Services tab (docs/UX-JOURNEYS.md §6.2): the menu, its prices in rupees
 * (stored as integer paise by the server), durations and visibility.
 *
 * There is no per-service buffer column in the schema; the shop-wide clean-up
 * buffer is shown for reference instead of inventing a field.
 */
export function ServicesSection({
  services,
  bufferMinutes,
}: {
  services: ManageServiceRow[];
  bufferMinutes: number;
}) {
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-h1 text-foreground sm:text-display">
            {t("admin.manage.services.title")}
          </h1>
          <ManageFormDialog
            triggerLabel={t("admin.manage.services.add")}
            title={t("admin.manage.services.createTitle")}
            action={saveServiceAction}
            submitLabel={t("admin.manage.common.save")}
          >
            {(state) => <ServiceFields state={state} />}
          </ManageFormDialog>
        </div>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.services.intro")}
        </p>
        <p className="text-caption text-muted-foreground">
          {t("admin.manage.services.bufferValue", { minutes: bufferMinutes })}{" "}
          {t("admin.manage.services.bufferNote")}
        </p>
      </header>

      {services.length === 0 ? (
        <EmptyState
          title={t("admin.manage.services.emptyTitle")}
          description={t("admin.manage.services.emptyDescription")}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {services.map((service) => (
            <li
              key={service.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="font-heading text-h3 text-foreground">{service.name}</h2>
                  <p className="text-small text-muted-foreground">
                    {formatPaise(service.pricePaise)} · {service.durationMinutes} min ·{" "}
                    {service.category ?? t("admin.manage.common.none")}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant={service.isActive ? "brass" : "muted"}>
                      {service.isActive
                        ? t("admin.manage.common.active")
                        : t("admin.manage.services.inactiveBadge")}
                    </Badge>
                    <Badge variant={service.isPublished ? "outline" : "muted"}>
                      {service.isPublished
                        ? t("admin.manage.common.published")
                        : t("admin.manage.services.unpublishedBadge")}
                    </Badge>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <ManageFormDialog
                    triggerLabel={t("admin.manage.common.edit")}
                    triggerAriaLabel={t("admin.manage.services.editLabel", { name: service.name })}
                    title={t("admin.manage.services.editTitle")}
                    action={saveServiceAction}
                    submitLabel={t("admin.manage.common.save")}
                  >
                    {(state) => <ServiceFields state={state} service={service} />}
                  </ManageFormDialog>
                  <ConfirmActionButton
                    action={setServiceActiveAction}
                    hiddenFields={{
                      id: service.id,
                      isActive: service.isActive ? "false" : "true",
                    }}
                    triggerLabel={
                      service.isActive
                        ? t("admin.manage.services.deactivateLabel", { name: service.name })
                        : t("admin.manage.services.activateLabel", { name: service.name })
                    }
                    title={
                      service.isActive
                        ? t("admin.manage.services.deactivateTitle")
                        : t("admin.manage.common.confirmTitle")
                    }
                    description={
                      service.isActive
                        ? t("admin.manage.services.deactivateBody")
                        : t("admin.manage.common.confirmActivateBody")
                    }
                    confirmLabel={
                      service.isActive
                        ? t("admin.manage.common.deactivate")
                        : t("admin.manage.common.activate")
                    }
                    destructive={service.isActive}
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ServiceFields({
  state,
  service,
}: {
  state: ManageActionState;
  service?: ManageServiceRow;
}) {
  return (
    <>
      {service ? <input type="hidden" name="id" value={service.id} /> : null}

      <Field id="service-name" label={t("admin.manage.services.name")} error={state.fieldErrors?.name}>
        {(props) => (
          <Input {...props} name="name" defaultValue={service?.name ?? ""} maxLength={120} required />
        )}
      </Field>

      <Field
        id="service-slug"
        label={t("admin.manage.services.slug")}
        hint={t("admin.manage.services.slugHint")}
        error={state.fieldErrors?.slug}
      >
        {(props) => (
          <Input {...props} name="slug" defaultValue={service?.slug ?? ""} maxLength={80} required />
        )}
      </Field>

      <Field
        id="service-category"
        label={t("admin.manage.services.category")}
        error={state.fieldErrors?.category}
      >
        {(props) => (
          <Input {...props} name="category" defaultValue={service?.category ?? ""} maxLength={60} />
        )}
      </Field>

      <Field
        id="service-description"
        label={t("admin.manage.services.description")}
        error={state.fieldErrors?.description}
      >
        {(props) => (
          <Textarea
            {...props}
            name="description"
            defaultValue={service?.description ?? ""}
            maxLength={2000}
            rows={3}
          />
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="service-price"
          label={t("admin.manage.services.price")}
          hint={t("admin.manage.services.priceHint")}
          error={state.fieldErrors?.priceRupees}
        >
          {(props) => (
            <Input
              {...props}
              name="priceRupees"
              inputMode="decimal"
              defaultValue={service ? formatRupeesInput(service.pricePaise) : ""}
              required
            />
          )}
        </Field>

        <Field
          id="service-duration"
          label={t("admin.manage.services.duration")}
          error={state.fieldErrors?.durationMinutes}
        >
          {(props) => (
            <Input
              {...props}
              name="durationMinutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={600}
              defaultValue={service?.durationMinutes ?? 30}
              required
            />
          )}
        </Field>
      </div>

      <CheckboxInput
        id="service-published"
        name="isPublished"
        label={t("admin.manage.services.published")}
        defaultChecked={service?.isPublished ?? false}
      />
      <CheckboxInput
        id="service-active"
        name="isActive"
        label={t("admin.manage.services.active")}
        defaultChecked={service?.isActive ?? true}
      />
    </>
  );
}
