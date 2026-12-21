import type { Metadata } from "next";
import { Suspense } from "react";

import { safeAdminNext } from "@/lib/admin/routing";
import { t } from "@/lib/messages";
import { shop } from "@/lib/shop";

import { AdminLoginForm } from "./admin-login-form";

export const metadata: Metadata = {
  title: t("admin.login.title"),
  robots: { index: false, follow: false },
};

async function LoginFormWithNext({
  searchParams,
}: Pick<PageProps<"/admin/login">, "searchParams">) {
  const params = await searchParams;
  const next = safeAdminNext(typeof params.next === "string" ? params.next : undefined);

  return <AdminLoginForm next={next} />;
}

/**
 * Staff sign-in (docs/UX-JOURNEYS.md §6.0). The only /admin route that does not
 * require a session. The post-login destination survives the redirect through
 * `?next=`, validated against same-app admin paths.
 */
export default function AdminLoginPage({ searchParams }: PageProps<"/admin/login">) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex flex-1 items-center justify-center px-gutter py-12"
    >
      <div className="flex w-full max-w-md flex-col gap-6 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-sm sm:p-8">
        <header className="flex flex-col gap-2">
          <p className="text-label font-medium tracking-wide text-muted-foreground uppercase">
            {shop.name} · {t("admin.shell.eyebrow")}
          </p>
          <h1 className="font-heading text-h1 text-foreground">{t("admin.login.title")}</h1>
          <p className="text-body text-muted-foreground">{t("admin.login.intro")}</p>
        </header>

        <Suspense fallback={<AdminLoginForm next="/admin" />}>
          <LoginFormWithNext searchParams={searchParams} />
        </Suspense>

        <p className="text-small text-muted-foreground">{t("admin.login.noAccountNote")}</p>
      </div>
    </main>
  );
}
