import { canViewInsights } from "@/lib/admin/insights";
import { mondayOf } from "@/lib/automation/operations";
import { addDays } from "@/lib/datetime";
import { isDayKey } from "@/lib/domain/reconcile";
import { loadMoneyDay, type MoneyActor } from "./admin-money";
import { loadInsights } from "./admin-insights";

export async function loadReports(actor: MoneyActor, day: string) {
  if (!canViewInsights(actor.role)) return { status: "forbidden" } as const;
  const monday = isDayKey(day) ? mondayOf(day) : null;
  if (!monday) return { status: "invalid" } as const;
  const [daily, weekly] = await Promise.all([
    loadMoneyDay(actor, day),
    loadInsights(actor, monday, addDays(monday, 6)),
  ]);
  if (daily.status === "error" || weekly.status === "error") return { status: "error" } as const;
  return { status: "ok", cashUp: daily.data.cashUp, week: weekly.data } as const;
}
