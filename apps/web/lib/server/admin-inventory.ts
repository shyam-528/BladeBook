import { z } from "zod";
import { can } from "@/lib/admin/permissions";
import { parseRupeesToPaise } from "@/lib/admin/manage";
import { readInventory, writeInventory } from "@/lib/data/admin-inventory";
import {
  isValidMovementDelta,
  isValidReorderLevel,
  parseWholeNumberText,
  parseSignedIntegerText,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_NAME_MAX_LENGTH,
  PRODUCT_SKU_MAX_LENGTH,
  STOCK_MOVEMENT_REASONS,
  STOCK_NOTE_MAX_LENGTH,
  isLowStock,
} from "@/lib/domain/inventory";
import { t } from "@/lib/messages";
import type { ManageActor } from "./admin-manage";
import { serviceError } from "./errors";
import { scanLowStock } from "./operations-reports";

export async function loadInventory(actor: ManageActor) {
  if (!can(actor.role, "manage.view")) return null;
  const data = await readInventory();
  return data && { ...data, reorder: data.products.filter(isLowStock) };
}

const required = (max: number) =>
  z
    .string()
    .trim()
    .min(1, t("admin.manage.errors.required"))
    .max(max, t("admin.manage.errors.tooLong", { max }));
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, t("admin.manage.errors.tooLong", { max }))
    .transform((value) => value || null);

const product = z.object({
  kind: z.literal("product"),
  id: z.uuid().optional(),
  name: required(PRODUCT_NAME_MAX_LENGTH),
  sku: required(PRODUCT_SKU_MAX_LENGTH),
  description: optional(PRODUCT_DESCRIPTION_MAX_LENGTH),
  price: z
    .string()
    .transform(parseRupeesToPaise)
    .pipe(z.number({ error: t("admin.manage.errors.price") })),
  reorderLevel: z
    .string()
    .transform(parseWholeNumberText)
    .pipe(
      z
        .number({ error: t("admin.inventory.levelError") })
        .refine(isValidReorderLevel, t("admin.inventory.levelError")),
    ),
  isActive: z.boolean(),
});
const movement = z
  .object({
    kind: z.literal("movement"),
    id: z.uuid(),
    movementId: z.uuid(),
    reason: z.enum(STOCK_MOVEMENT_REASONS, { error: t("admin.inventory.reasonError") }),
    delta: z
      .string()
      .transform(parseSignedIntegerText)
      .pipe(z.number({ error: t("admin.inventory.deltaError") })),
    note: optional(STOCK_NOTE_MAX_LENGTH),
  })
  .refine((value) => isValidMovementDelta(value.reason, value.delta), {
    path: ["delta"],
    message: t("admin.inventory.deltaError"),
  });

export async function changeInventory(
  actor: ManageActor,
  kind: "product" | "movement",
  fields: unknown,
) {
  if (!can(actor.role, kind === "product" ? "manage.product.save" : "manage.stock.move")) {
    return {
      status: "error",
      error: serviceError("FORBIDDEN", "Only the owner can change inventory.", 403),
    } as const;
  }
  const parsed = (kind === "product" ? product : movement).safeParse(fields);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    return { code: "validation", fieldErrors } as const;
  }
  const code = await writeInventory(parsed.data);
  // A24 is also scanned by the scheduler. A notification failure must never
  // invite the operator to submit a committed stock change again.
  if (code === "saved") await scanLowStock({ now: new Date() }).catch(() => undefined);
  return { code } as const;
}
