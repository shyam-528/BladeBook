"use client";

import { useState } from "react";

import { saveCouponAction, setCouponActiveAction } from "@/app/admin/manage-actions";
import type { ManageActionState } from "@/app/admin/manage-action-state";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { couponValueInput } from "@/lib/admin/manage-schemas";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import type { ManageCouponRow } from "@/lib/data/admin-manage";
import { formatDateInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";

import {
  CheckboxInput,
  ConfirmActionButton,
  Field,
  ManageFormDialog,
  Select,
  Textarea,
} from "./manage-form";

/** ISO instant -> the shop-local `YYYY-MM-DDTHH:MM` a datetime-local input needs. */
function toLocalDateTimeInput(iso: string | null): string {
  if (iso === null) {
    return "";
  }

  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SHOP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function couponSummary(coupon: ManageCouponRow): string {
  return coupon.discountType === "percent"
    ? t("admin.manage.coupons.percentOff", { value: coupon.discountValue })
    : t("admin.manage.coupons.fixedOff", { value: formatPaise(coupon.discountValue) });
}

/**
 * Coupons tab. Redemption count is the database's; the form never sends it.
 * Deactivating keeps the count so a re-activated code resumes from its usage.
 */
export function CouponsSection({ rows }: { rows: ManageCouponRow[] }) {
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-h1 text-foreground sm:text-display">
            {t("admin.manage.coupons.title")}
          </h1>
          <ManageFormDialog
            triggerLabel={t("admin.manage.coupons.add")}
            title={t("admin.manage.coupons.addTitle")}
            action={saveCouponAction}
            submitLabel={t("admin.manage.common.save")}
            wide
          >
            {(state) => <CouponFields state={state} />}
          </ManageFormDialog>
        </div>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.coupons.intro")}
        </p>
      </header>

      {rows.length === 0 ? (
        <EmptyState
          title={t("admin.manage.coupons.emptyTitle")}
          description={t("admin.manage.coupons.emptyDescription")}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((coupon) => (
            <li
              key={coupon.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="font-heading text-h3 text-foreground">{coupon.code}</h2>
                  <p className="text-small text-muted-foreground">
                    {couponSummary(coupon)}
                    {coupon.minOrderPaise > 0
                      ? ` · ${t("admin.manage.coupons.minOrder")} ${formatPaise(coupon.minOrderPaise)}`
                      : ""}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {coupon.validUntil === null
                      ? t("admin.manage.coupons.noExpiry")
                      : t("admin.manage.coupons.expiry", {
                          date: formatDateInZone(coupon.validUntil, SHOP_TIME_ZONE),
                        })}
                    {" · "}
                    {coupon.maxRedemptions === null
                      ? t("admin.manage.coupons.usage", { count: coupon.redemptionCount })
                      : t("admin.manage.coupons.usageLimited", {
                          count: coupon.redemptionCount,
                          max: coupon.maxRedemptions,
                        })}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant={coupon.isActive ? "brass" : "muted"}>
                      {coupon.isActive
                        ? t("admin.manage.common.active")
                        : t("admin.manage.common.inactive")}
                    </Badge>
                    <Badge variant="outline">
                      {coupon.discountType === "percent"
                        ? t("admin.manage.coupons.typePercent")
                        : t("admin.manage.coupons.typeFixed")}
                    </Badge>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <ManageFormDialog
                    triggerLabel={t("admin.manage.common.edit")}
                    triggerAriaLabel={t("admin.manage.coupons.editLabel", { code: coupon.code })}
                    title={t("admin.manage.coupons.editTitle")}
                    action={saveCouponAction}
                    submitLabel={t("admin.manage.common.save")}
                    wide
                  >
                    {(state) => <CouponFields state={state} coupon={coupon} />}
                  </ManageFormDialog>
                  <ConfirmActionButton
                    action={setCouponActiveAction}
                    hiddenFields={{
                      id: coupon.id,
                      isActive: coupon.isActive ? "false" : "true",
                    }}
                    triggerLabel={
                      coupon.isActive
                        ? t("admin.manage.coupons.deactivateLabel", { code: coupon.code })
                        : t("admin.manage.coupons.activateLabel", { code: coupon.code })
                    }
                    title={
                      coupon.isActive
                        ? t("admin.manage.coupons.deactivateTitle")
                        : t("admin.manage.common.confirmTitle")
                    }
                    description={
                      coupon.isActive
                        ? t("admin.manage.coupons.deactivateBody")
                        : t("admin.manage.common.confirmActivateBody")
                    }
                    confirmLabel={
                      coupon.isActive
                        ? t("admin.manage.common.deactivate")
                        : t("admin.manage.common.activate")
                    }
                    destructive={coupon.isActive}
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

function CouponFields({
  state,
  coupon,
}: {
  state: ManageActionState;
  coupon?: ManageCouponRow;
}) {
  const [discountType, setDiscountType] = useState<"percent" | "fixed">(
    coupon?.discountType ?? "percent",
  );

  return (
    <>
      {coupon ? <input type="hidden" name="id" value={coupon.id} /> : null}

      <Field id="coupon-code" label={t("admin.manage.coupons.code")} error={state.fieldErrors?.code}>
        {(props) => (
          <Input
            {...props}
            name="code"
            defaultValue={coupon?.code ?? ""}
            maxLength={40}
            required
          />
        )}
      </Field>

      <Field
        id="coupon-description"
        label={t("admin.manage.coupons.description")}
        error={state.fieldErrors?.description}
      >
        {(props) => (
          <Textarea
            {...props}
            name="description"
            defaultValue={coupon?.description ?? ""}
            maxLength={200}
            rows={2}
          />
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="coupon-type"
          label={t("admin.manage.coupons.type")}
          error={state.fieldErrors?.discountType}
        >
          {(props) => (
            <Select
              {...props}
              name="discountType"
              value={discountType}
              onChange={(event) => setDiscountType(event.target.value === "fixed" ? "fixed" : "percent")}
            >
              <option value="percent">{t("admin.manage.coupons.typePercent")}</option>
              <option value="fixed">{t("admin.manage.coupons.typeFixed")}</option>
            </Select>
          )}
        </Field>

        <Field
          id="coupon-value"
          label={
            discountType === "percent"
              ? t("admin.manage.coupons.valuePercent")
              : t("admin.manage.coupons.valueFixed")
          }
          error={state.fieldErrors?.discountValue}
        >
          {(props) => (
            <Input
              {...props}
              name="discountValue"
              inputMode={discountType === "percent" ? "numeric" : "decimal"}
              defaultValue={
                coupon ? couponValueInput(coupon.discountType, coupon.discountValue) : ""
              }
              required
            />
          )}
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="coupon-min-order"
          label={t("admin.manage.coupons.minOrder")}
          hint={t("admin.manage.coupons.minOrderHint")}
          error={state.fieldErrors?.minOrderRupees}
        >
          {(props) => (
            <Input
              {...props}
              name="minOrderRupees"
              inputMode="decimal"
              defaultValue={coupon ? couponValueInput("fixed", coupon.minOrderPaise) : ""}
            />
          )}
        </Field>

        {discountType === "percent" ? (
          <Field
            id="coupon-max-discount"
            label={t("admin.manage.coupons.maxDiscount")}
            hint={t("admin.manage.coupons.maxDiscountHint")}
            error={state.fieldErrors?.maxDiscountRupees}
          >
            {(props) => (
              <Input
                {...props}
                name="maxDiscountRupees"
                inputMode="decimal"
                defaultValue={
                  coupon?.maxDiscountPaise === null || coupon?.maxDiscountPaise === undefined
                    ? ""
                    : couponValueInput("fixed", coupon.maxDiscountPaise)
                }
              />
            )}
          </Field>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="coupon-valid-from"
          label={t("admin.manage.coupons.validFrom")}
          error={state.fieldErrors?.validFromLocal}
        >
          {(props) => (
            <Input
              {...props}
              name="validFromLocal"
              type="datetime-local"
              defaultValue={toLocalDateTimeInput(coupon?.validFrom ?? null)}
            />
          )}
        </Field>
        <Field
          id="coupon-valid-until"
          label={t("admin.manage.coupons.validUntil")}
          error={state.fieldErrors?.validUntilLocal}
        >
          {(props) => (
            <Input
              {...props}
              name="validUntilLocal"
              type="datetime-local"
              defaultValue={toLocalDateTimeInput(coupon?.validUntil ?? null)}
            />
          )}
        </Field>
      </div>

      <Field
        id="coupon-max-redemptions"
        label={t("admin.manage.coupons.maxRedemptions")}
        hint={t("admin.manage.coupons.maxRedemptionsHint")}
        error={state.fieldErrors?.maxRedemptions}
      >
        {(props) => (
          <Input
            {...props}
            name="maxRedemptions"
            type="number"
            inputMode="numeric"
            min={1}
            defaultValue={coupon?.maxRedemptions ?? ""}
          />
        )}
      </Field>

      <CheckboxInput
        id="coupon-active"
        name="isActive"
        label={t("admin.manage.coupons.active")}
        defaultChecked={coupon?.isActive ?? true}
      />
    </>
  );
}
