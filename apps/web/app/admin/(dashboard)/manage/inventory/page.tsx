import { InventorySection } from "@/components/admin/manage/inventory-section";
import { ManageLoadError } from "@/components/admin/manage/manage-load-error";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadInventory } from "@/lib/server/admin-inventory";

export const metadata = { title: t("admin.manage.tabs.inventory") };
export const instant = false;

export default async function InventoryPage() {
  const actor = await requireAdminArea("manage");
  const view = await loadInventory(actor);
  return view ? <InventorySection {...view} /> : <ManageLoadError title={metadata.title} />;
}
