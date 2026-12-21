import { Alert, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import type { TodayActionState } from "@/app/admin/today-action-state";
import { t } from "@/lib/messages";

import type { StatusPresentation } from "./status";

/**
 * Small shared pieces of the Today screen. Text always names the status, so
 * the colour and icon are reinforcement, never the only signal.
 */
export function StatusBadge({ presentation }: { presentation: StatusPresentation }) {
  const Icon = presentation.icon;

  return (
    <Badge variant={presentation.variant}>
      <Icon aria-hidden="true" />
      {t(presentation.labelKey)}
    </Badge>
  );
}

interface ActionMessage {
  tone: "success" | "error";
  text: string;
}

/** Turns the serializable action state into one catalogue message. */
export function actionMessage(state: TodayActionState): ActionMessage | null {
  if (state.code === null) {
    return null;
  }

  switch (state.code) {
    case "status_updated":
      return { tone: "success", text: t("admin.today.messages.statusUpdated") };
    case "status_already":
      return { tone: "success", text: t("admin.today.messages.statusAlready") };
    case "walkin_updated":
      return { tone: "success", text: t("admin.today.messages.walkinUpdated") };
    case "walkin_already":
      return { tone: "success", text: t("admin.today.messages.walkinAlready") };
    case "booking_created":
      return {
        tone: "success",
        text: t("admin.today.phone.success", {
          name: state.values?.name ?? "",
          time: state.values?.time ?? "",
        }),
      };
    case "queue_empty":
      return { tone: "error", text: t("admin.today.errors.queueEmpty") };
    case "forbidden":
      return { tone: "error", text: t("admin.today.errors.forbidden") };
    case "invalid_transition":
      return { tone: "error", text: t("admin.today.errors.invalidTransition") };
    case "too_early":
      return {
        tone: "error",
        text:
          state.values?.time === undefined
            ? t("admin.today.errors.tooEarlyNoTime")
            : t("admin.today.errors.tooEarly", { time: state.values.time }),
      };
    case "slot_taken":
      return { tone: "error", text: t("admin.today.errors.slotTaken") };
    case "validation":
      return { tone: "error", text: t("admin.today.errors.validation") };
    case "not_found":
      return { tone: "error", text: t("admin.today.errors.notFound") };
    case "unavailable":
      return { tone: "error", text: t("admin.today.errors.unavailable") };
  }
}

/** Inline success or error for a server action; announced politely or once. */
export function ActionFeedback({ state }: { state: TodayActionState }) {
  const message = actionMessage(state);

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
