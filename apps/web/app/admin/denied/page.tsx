import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { Button } from "@/components/ui/button";
import { AREA_LABEL_KEYS, ROLE_LABEL_KEYS } from "@/components/admin/area-labels";
import { requireAdminAuthState } from "@/lib/admin/auth";
import { areaPath, navAreasForRole } from "@/lib/admin/roles";
import { t } from "@/lib/messages";

import { signOutAction } from "../actions";

export const metadata: Metadata = {
  title: t("admin.denied.title"),
  robots: { index: false, follow: false },
};

// Fully dynamic: the page depends on the signed-in cookies.
export const instant = false;

/**
 * Permission denied (docs/UX-JOURNEYS.md §6.0): explains the role in text
 * instead of hiding a button, and offers sign-out and a way back to an area the
 * role can open. Never shows dashboard data.
 */
export default async function AdminDeniedPage() {
  // Per-user content: never prerender a redirect at build time.
  await connection();

  const state = await requireAdminAuthState();

  const email = state.status === "not-staff" ? state.email : state.staff.email;
  const role = state.status === "staff" ? state.staff.role : null;
  const allowedAreas = role === null ? [] : navAreasForRole(role);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex flex-1 items-center justify-center px-gutter py-12"
    >
      <div className="flex w-full max-w-lg flex-col gap-5 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-sm sm:p-8">
        <h1 className="font-heading text-h1 text-foreground">{t("admin.denied.title")}</h1>
        <p className="text-body text-muted-foreground">{t("admin.denied.intro")}</p>

        <p className="text-small text-muted-foreground">
          {email === null
            ? t("admin.denied.signedInUnknownEmail")
            : t("admin.denied.signedInAs", { email })}
        </p>

        <p className="text-body text-foreground">
          {state.status === "not-staff"
            ? t("admin.denied.notStaff")
            : t("admin.denied.roleReason", {
                role: t(ROLE_LABEL_KEYS[state.staff.role]),
                areas: allowedAreas.map((area) => t(AREA_LABEL_KEYS[area])).join(", "),
              })}
        </p>

        <div className="flex flex-col gap-3 sm:flex-row">
          {allowedAreas.length > 0 ? (
            <Button asChild>
              <Link href={areaPath(allowedAreas[0] ?? "today")}>
                {t("admin.denied.backToDashboard")}
              </Link>
            </Button>
          ) : null}

          <form action={signOutAction}>
            <Button type="submit" variant="outline">
              {t("admin.denied.signOut")}
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}
