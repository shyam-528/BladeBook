"use server";

import { revalidatePath } from "next/cache";
import { requireAdminArea } from "@/lib/admin/auth";
import { changeInventory } from "@/lib/server/admin-inventory";
import type { ManageActionState } from "./manage-action-state";

export async function inventoryAction(
  _: ManageActionState,
  form: FormData,
): Promise<ManageActionState> {
  const actor = await requireAdminArea("manage");
  const kind = form.get("kind");
  if (kind !== "movement" && kind !== "product") return { outcome: "error", code: "validation" };
  const result = await changeInventory(actor, kind, {
    ...Object.fromEntries(form),
    kind,
    isActive: form.get("isActive") === "on",
  });
  if ("error" in result) return { outcome: "error", code: "forbidden" };
  if (result.code === "saved") {
    revalidatePath("/admin/manage/inventory");
    return { outcome: "success", code: "saved" };
  }
  if (result.code === "stock") return { outcome: "error", code: "stock" };
  return { outcome: "error", ...result };
}
