import { ManageTabs } from "@/components/admin/manage/manage-tabs";

/**
 * Manage shell: the section tabs above each tab's content. The layout does not
 * guard - every page below calls requireAdminArea("manage") itself, because a
 * layout is not re-rendered on client navigation and is never the boundary.
 */
export default function ManageLayout({ children }: LayoutProps<"/admin/manage">) {
  return (
    <div className="flex flex-col gap-6">
      <ManageTabs />
      {children}
    </div>
  );
}
