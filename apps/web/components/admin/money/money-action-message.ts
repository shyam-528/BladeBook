import type { MoneyActionState } from "@/app/admin/money-action-state";
import { t } from "@/lib/messages";

/**
 * Maps a Money action state to one catalogue message. Shared by the client
 * forms so neither ever renders a raw service or database error.
 */

export function actionErrorMessage(state: MoneyActionState): string | null {
  switch (state.code) {
    case null:
    case "expenseSaved":
      return null;
    case "forbidden":
      return t("admin.money.action.forbidden");
    case "validation":
      return t("admin.money.action.validation");
    case "unavailable":
      return t("admin.money.action.unavailable");
  }
}

export function actionSuccessMessage(state: MoneyActionState): string | null {
  return state.code === "expenseSaved" ? t("admin.money.action.saved") : null;
}
