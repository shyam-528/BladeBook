import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/messages";

/** Loading skeleton for the Money tabs and tables (aria-busy + text status). */
export default function MoneyLoading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true">
      <span className="sr-only">{t("admin.money.states.loading")}</span>
      <Skeleton className="h-10 w-40" />
      <Skeleton className="h-5 w-full max-w-prose" />
      <div className="flex gap-2">
        <Skeleton className="h-11 w-24" />
        <Skeleton className="h-11 w-24" />
        <Skeleton className="h-11 w-24" />
      </div>
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
