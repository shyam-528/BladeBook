import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_MONEY_RANGE_DAYS, type MoneyRange, type MoneyTab } from "@/lib/admin/money";
import { t } from "@/lib/messages";

/**
 * From/To range form for Commission and Export. A GET form like the day
 * picker; an invalid range is reported by the server and reset to today.
 */
export function MoneyRangeForm({ tab, range }: { tab: MoneyTab; range: MoneyRange }) {
  return (
    <form
      method="get"
      action="/admin/money"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
    >
      <input type="hidden" name="tab" value={tab} />
      <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">
        <div className="flex flex-col gap-2">
          <Label htmlFor="money-from">{t("admin.money.range.from")}</Label>
          <Input id="money-from" name="from" type="date" defaultValue={range.from} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="money-to">{t("admin.money.range.to")}</Label>
          <Input id="money-to" name="to" type="date" defaultValue={range.to} />
        </div>
      </div>
      <p className="text-caption text-muted-foreground">
        {t("admin.money.range.hint", { max: MAX_MONEY_RANGE_DAYS })}
      </p>
      {range.problem === null ? null : (
        <p role="alert" className="text-caption text-destructive">
          {range.problem === "order"
            ? t("admin.money.range.order")
            : t("admin.money.range.tooLong", { max: MAX_MONEY_RANGE_DAYS })}
        </p>
      )}
      <div>
        <Button type="submit" variant="secondary">
          {t("admin.money.range.apply")}
        </Button>
      </div>
    </form>
  );
}
