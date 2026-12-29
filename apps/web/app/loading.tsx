"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { CustomerPage } from "@/components/site/customer-page";
import { useT } from "@/lib/messages/customer";

export default function Loading() {
  return (
    <CustomerPage>
      <LoadingContent />
    </CustomerPage>
  );
}

function LoadingContent() {
  const t = useT();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      aria-busy="true"
      aria-live="polite"
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <p role="status" className="sr-only">
        {t("states.loading.title")}
      </p>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-9 w-56 sm:h-12 sm:w-72" />
        <Skeleton className="h-4 w-full max-w-prose" />
        <Skeleton className="h-4 w-3/4 max-w-prose" />
      </div>
      <Skeleton className="h-16 w-full rounded-lg" />
      <Skeleton className="h-20 w-full rounded-lg" />
    </main>
  );
}
