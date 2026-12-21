import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/messages";

/** Loading skeleton for the Customers list and detail (aria-busy + text status). */
export default function CustomersLoading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true">
      <span className="sr-only">{t("admin.customers.states.loading")}</span>
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-5 w-full max-w-prose" />
      <Skeleton className="h-11 w-full max-w-md" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    </div>
  );
}
