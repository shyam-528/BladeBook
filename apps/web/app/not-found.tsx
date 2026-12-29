"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CustomerPage } from "@/components/site/customer-page";
import { useT } from "@/lib/messages/customer";

export default function NotFound() {
  return (
    <CustomerPage>
      <NotFoundContent />
    </CustomerPage>
  );
}

function NotFoundContent() {
  const t = useT();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <EmptyState
        title={t("states.notFound.title")}
        description={t("states.notFound.description")}
        action={
          <Button asChild>
            <Link href="/">{t("states.notFound.action")}</Link>
          </Button>
        }
      />
    </main>
  );
}
