import type { Metadata } from "next";
import { connection } from "next/server";

import { AdminHeader } from "@/components/admin/admin-header";
import { AdminNav } from "@/components/admin/admin-nav";
import { requireAdminArea } from "@/lib/admin/auth";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// The shell is per-user (session cookies); never prerender it.
export const instant = false;

/**
 * Admin shell (docs/UX-JOURNEYS.md §6.0): header, role-filtered navigation and
 * the content area. The layout guards the shell, but it is not the security
 * boundary - every page below calls `requireAdminArea` again, because layouts
 * do not re-render on client navigation.
 */
export default async function AdminDashboardLayout({ children }: LayoutProps<"/admin">) {
  // The shell is per-user: force request-time rendering so the session check is
  // never baked into a static response at build time.
  await connection();

  const staff = await requireAdminArea();

  return (
    <div className="flex min-h-dvh flex-col bg-muted/30">
      <AdminHeader staff={staff} />
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col lg:flex-row">
        <AdminNav role={staff.role} />
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-gutter py-6 sm:px-gutter-md lg:py-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
