import { Alert, AlertTitle } from "@/components/ui/alert";
import { t } from "@/lib/messages";

import type { ManageActionState } from "@/app/admin/manage-action-state";

/**
 * Turns the serializable Manage action state into catalogue text.
 *
 * Codes never carry raw database or Zod messages to the browser; each one has
 * a written message here, and time-off results include the A10 counts the
 * server reported.
 */
export function manageMessage(
  state: ManageActionState,
): { tone: "success" | "error"; text: string } | null {
  switch (state.code) {
    case null:
      return null;
    case "created":
      return { tone: "success", text: t("admin.manage.feedback.created") };
    case "saved":
      return { tone: "success", text: t("admin.manage.feedback.saved") };
    case "deleted":
      return { tone: "success", text: t("admin.manage.feedback.deleted") };
    case "activated":
      return { tone: "success", text: t("admin.manage.feedback.activated") };
    case "deactivated":
      return { tone: "success", text: t("admin.manage.feedback.deactivated") };
    case "timeOffCreated":
      return {
        tone: "success",
        text: t("admin.manage.feedback.timeOffCreated", {
          affected: state.values?.affected ?? "0",
          offered: state.values?.offered ?? "0",
          unresolved: state.values?.unresolved ?? "0",
          ownerAlerts: state.values?.ownerAlerts ?? "0",
        }),
      };
    case "validation":
      return { tone: "error", text: t("admin.manage.feedback.validation") };
    case "duplicate":
      return { tone: "error", text: t("admin.manage.feedback.duplicate") };
    case "stock":
      return { tone: "error", text: t("admin.inventory.stockError") };
    case "overlap":
      return { tone: "error", text: t("admin.manage.feedback.overlap") };
    case "notFound":
      return { tone: "error", text: t("admin.manage.feedback.notFound") };
    case "forbidden":
      return { tone: "error", text: t("admin.manage.feedback.forbidden") };
    case "unavailable":
      return { tone: "error", text: t("admin.manage.feedback.unavailable") };
  }
}

/** Inline result of a Manage action; `role` comes from the Alert variant. */
export function ManageFeedback({ state }: { state: ManageActionState }) {
  const message = manageMessage(state);

  if (message === null) {
    return null;
  }

  return message.tone === "success" ? (
    <Alert variant="default">
      <AlertTitle>{message.text}</AlertTitle>
    </Alert>
  ) : (
    <Alert variant="destructive">
      <AlertTitle>{message.text}</AlertTitle>
    </Alert>
  );
}

/** The field-level message; the input points at it with aria-describedby. */
export function FieldError({ state, name }: { state: ManageActionState; name: string }) {
  const message = state.fieldErrors?.[name];

  if (message === undefined) {
    return null;
  }

  return <p className="text-caption text-destructive">{message}</p>;
}
