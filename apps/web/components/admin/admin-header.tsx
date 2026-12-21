import { connection } from "next/server";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { ROLE_LABEL_KEYS } from "@/components/admin/area-labels";
import { signOutAction } from "@/app/admin/actions";
import type { AdminStaffIdentity } from "@/lib/admin/access";
import { formatDateKey, todayKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { shop } from "@/lib/shop";

/** Shop time zone for the header date; timestamps stay UTC in the database. */
const SHOP_TIME_ZONE = "Asia/Kolkata";

/**
 * Admin header: shop name, the day in shop time, the signed-in staff member
 * and their role badge, and sign-out. The date is request-time data, so it
 * streams inside Suspense instead of blocking the shell.
 */
export function AdminHeader({ staff }: { staff: AdminStaffIdentity }) {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 px-gutter py-3 sm:flex-row sm:items-center sm:justify-between sm:px-gutter-md">
        <div className="flex flex-col gap-0.5">
          <p className="text-label font-medium tracking-wide text-foreground uppercase">
            {shop.name} · {t("admin.shell.eyebrow")}
          </p>
          <p className="text-small text-muted-foreground">
            <Suspense fallback={<span aria-hidden="true">&nbsp;</span>}>
              <HeaderDate />
            </Suspense>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-full border border-border bg-muted px-3 py-1 text-small font-medium text-foreground">
            {t(ROLE_LABEL_KEYS[staff.role])}
          </span>
          <span className="text-small text-muted-foreground">
            {t("admin.shell.signedInAs", { name: staff.displayName })}
          </span>
          <form action={signOutAction}>
            <Button type="submit" variant="outline" size="sm">
              {t("admin.shell.signOut")}
            </Button>
          </form>
        </div>
      </div>
    </header>
  );
}

async function HeaderDate() {
  await connection();
  const key = todayKey(SHOP_TIME_ZONE);

  return <time dateTime={key}>{formatDateKey(key)}</time>;
}
