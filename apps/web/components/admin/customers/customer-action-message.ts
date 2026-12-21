import type { CustomerActionState } from "@/app/admin/customers-action-state";
import { t } from "@/lib/messages";

/**
 * Maps a Customers action state to one catalogue message. Shared by the
 * client forms so neither ever renders a raw service or database error.
 */

export function actionErrorMessage(state: CustomerActionState): string | null {
  switch (state.code) {
    case null:
    case "noteSaved":
    case "mobileRevealed":
      return null;
    case "forbidden":
      return t("admin.customers.action.forbidden");
    case "notFound":
      return t("admin.customers.action.notFound");
    case "validation":
      return t("admin.customers.action.validation");
    case "unavailable":
      return t("admin.customers.action.unavailable");
  }
}

export function actionSuccessMessage(state: CustomerActionState): string | null {
  switch (state.code) {
    case "noteSaved":
      return t("admin.customers.action.noteSaved");
    case "mobileRevealed":
      return t("admin.customers.action.mobileRevealed");
    default:
      return null;
  }
}
