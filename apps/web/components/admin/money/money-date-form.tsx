import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MoneyTab } from "@/lib/admin/money";
import { t } from "@/lib/messages";

/**
 * The shop-day picker shared by Payments, Refunds, Cash-up and Expenses.
 * A plain GET form: the date is a URL parameter the server parses, and the
 * browser never computes a total from it.
 */
export function MoneyDateForm({ tab, day }: { tab: MoneyTab; day: string }) {
  return (
    <form
      method="get"
      action="/admin/money"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground sm:flex-row sm:items-end"
    >
      <input type="hidden" name="tab" value={tab} />
      <div className="flex flex-col gap-2 sm:max-w-xs sm:flex-1">
        <Label htmlFor="money-day">{t("admin.money.date.label")}</Label>
        <Input id="money-day" name="date" type="date" defaultValue={day} />
        <p className="text-caption text-muted-foreground">{t("admin.money.date.hint")}</p>
      </div>
      <Button type="submit" variant="secondary" className="sm:w-auto">
        {t("admin.money.date.apply")}
      </Button>
    </form>
  );
}
