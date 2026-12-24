"use client";

import { useState } from "react";
import { inventoryAction } from "@/app/admin/inventory-actions";
import type { ManageActionState } from "@/app/admin/manage-action-state";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { formatRupeesInput } from "@/lib/admin/manage";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import type { Inventory, Product } from "@/lib/data/admin-inventory";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { formatStockDelta, STOCK_MOVEMENT_REASONS } from "@/lib/domain/inventory";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import { CheckboxInput, Field, ManageFormDialog, Select, Textarea } from "./manage-form";

function ProductDialog({ product }: { product?: Product }) {
  const title = product
    ? t("admin.inventory.edit", { name: product.name })
    : t("admin.inventory.add");
  return (
    <ManageFormDialog
      action={inventoryAction}
      triggerLabel={product ? t("admin.manage.common.edit") : title}
      triggerAriaLabel={title}
      title={title}
      submitLabel={t("admin.manage.common.save")}
      description={t("admin.inventory.intro")}
    >
      {({ fieldErrors }) => (
        <>
          <input type="hidden" name="kind" value="product" />
          {product && <input type="hidden" name="id" value={product.id} />}
          <Field id="product-name" label={t("admin.inventory.name")} error={fieldErrors?.name}>
            {(props) => <Input {...props} name="name" required defaultValue={product?.name} />}
          </Field>
          <Field id="product-sku" label={t("admin.inventory.sku")} error={fieldErrors?.sku}>
            {(props) => <Input {...props} name="sku" required defaultValue={product?.sku} />}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="product-price" label={t("admin.inventory.price")} error={fieldErrors?.price}>
              {(props) => (
                <Input
                  {...props}
                  name="price"
                  required
                  inputMode="decimal"
                  defaultValue={product ? formatRupeesInput(product.pricePaise) : ""}
                />
              )}
            </Field>
            <Field
              id="product-level"
              label={t("admin.inventory.level")}
              error={fieldErrors?.reorderLevel}
            >
              {(props) => (
                <Input
                  {...props}
                  name="reorderLevel"
                  required
                  inputMode="numeric"
                  defaultValue={product?.reorderLevel ?? 0}
                />
              )}
            </Field>
          </div>
          <Field
            id="product-description"
            label={t("admin.inventory.description")}
            error={fieldErrors?.description}
          >
            {(props) => (
              <Textarea {...props} name="description" defaultValue={product?.description ?? ""} />
            )}
          </Field>
          <CheckboxInput
            id="product-active"
            name="isActive"
            defaultChecked={product?.isActive ?? true}
            label={t("admin.manage.common.active")}
          />
        </>
      )}
    </ManageFormDialog>
  );
}

function MovementFields({
  product,
  fieldErrors,
}: {
  product: Product;
  fieldErrors: ManageActionState["fieldErrors"];
}) {
  // The dialog mounts once per intentional movement. Retries retain its ID.
  const [movementId] = useState(() => crypto.randomUUID());
  return (
    <>
      <input type="hidden" name="kind" value="movement" />
      <input type="hidden" name="id" value={product.id} />
      <input type="hidden" name="movementId" value={movementId} />
      <Field id="stock-reason" label={t("admin.inventory.reason")} error={fieldErrors?.reason}>
        {(props) => (
          <Select {...props} name="reason">
            {STOCK_MOVEMENT_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {t(`admin.inventory.${reason}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        id="stock-delta"
        label={t("admin.inventory.delta")}
        error={fieldErrors?.delta}
        hint={t("admin.inventory.hint")}
      >
        {(props) => <Input {...props} name="delta" required />}
      </Field>
      <Field id="stock-note" label={t("admin.inventory.note")} error={fieldErrors?.note}>
        {(props) => <Textarea {...props} name="note" />}
      </Field>
    </>
  );
}

function balance(product: Product) {
  return t("admin.inventory.balance", {
    quantity: product.stockQuantity,
    level: product.reorderLevel,
  });
}

export function InventorySection({
  products,
  movements,
  reorder,
}: Inventory & { reorder: Product[] }) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const low = new Set(reorder.map((p) => p.id));
  return (
    <div className="flex min-w-0 flex-col gap-6 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-h1 sm:text-display">{t("admin.manage.tabs.inventory")}</h1>
        <ProductDialog />
      </header>
      {!products.length ? (
        <EmptyState title={t("admin.inventory.empty")} description={t("admin.inventory.intro")} />
      ) : (
        <>
          <section className="rounded-xl bg-ink p-4 text-cream">
            <h2 className="font-heading text-h2">
              {t("admin.inventory.reorder")} · {reorder.length}
            </h2>
            {reorder.length === 0 ? (
              <p className="mt-2 text-small">{t("admin.inventory.clear")}</p>
            ) : (
              <ul className="mt-2 divide-y divide-cream/20">
                {reorder.map((p) => (
                  <li key={p.id}>
                    <a
                      href={`#product-${p.id}`}
                      className="flex min-h-touch flex-wrap items-center justify-between gap-2 py-2 text-small"
                    >
                      <span className="underline underline-offset-4">
                        {p.name} · {p.sku}
                      </span>
                      <span>
                        {t("admin.inventory.short", { count: p.reorderLevel - p.stockQuantity })}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="space-y-3">
            <h2 className="font-heading text-h2">{t("admin.inventory.products")}</h2>
            <ul className="space-y-3">
              {products.map((p) => (
                <li
                  key={p.id}
                  id={`product-${p.id}`}
                  className="flex scroll-mt-24 flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-4"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-caption text-muted-foreground">
                      {p.sku} · {formatPaise(p.pricePaise)}
                    </p>
                    <h3 className="font-heading text-h3">{p.name}</h3>
                    <p className="text-small tabular-nums">{balance(p)}</p>
                    {low.has(p.id) && <Badge variant="brass">{t("admin.inventory.low")}</Badge>}
                    {!p.isActive && (
                      <Badge variant="muted">{t("admin.manage.common.inactive")}</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {p.isActive && (
                      <ManageFormDialog
                        action={inventoryAction}
                        triggerLabel={t("admin.inventory.record")}
                        triggerAriaLabel={t("admin.inventory.update", { name: p.name })}
                        title={t("admin.inventory.update", { name: p.name })}
                        description={balance(p)}
                        submitLabel={t("admin.inventory.record")}
                      >
                        {(state) => <MovementFields product={p} fieldErrors={state.fieldErrors} />}
                      </ManageFormDialog>
                    )}
                    <ProductDialog product={p} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section className="space-y-2">
            <h2 className="font-heading text-h2">{t("admin.inventory.history")}</h2>
            <p className="text-small text-muted-foreground">
              {t(movements.length ? "admin.inventory.historyHint" : "admin.inventory.noHistory")}
            </p>
            <ol className="divide-y divide-border">
              {movements.map((m) => (
                <li key={m.id} className="py-3 text-small">
                  <div className="flex justify-between gap-3">
                    <strong>
                      {byId.get(m.productId)?.name} · {t(`admin.inventory.${m.reason}`)}
                    </strong>
                    <strong className="tabular-nums">{formatStockDelta(m.delta)}</strong>
                  </div>
                  <time className="text-caption text-muted-foreground" dateTime={m.createdAt}>
                    {formatDateInZone(m.createdAt, SHOP_TIME_ZONE)} ·{" "}
                    {formatTimeInZone(m.createdAt, SHOP_TIME_ZONE)}
                  </time>
                  {m.note && <p>{m.note}</p>}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
