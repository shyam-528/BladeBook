import { Alert, AlertTitle } from "@/components/ui/alert";
import { t } from "@/lib/messages";

import type { AutomationActionState } from "@/app/admin/automations-action-state";

import { channelLabel } from "./automation-labels";

/**
 * Turns the serializable Automations action state into catalogue text.
 *
 * Codes never carry raw database, provider or Zod messages to the browser;
 * each one has a written message here. A failed test send names the notifier
 * code the server returned so the owner can see why it did not go out.
 */
export function automationMessage(
  state: AutomationActionState,
): { tone: "success" | "error"; text: string } | null {
  switch (state.code) {
    case null:
      return null;
    case "enabled":
      return { tone: "success", text: t("admin.automations.feedback.enabled") };
    case "disabled":
      return { tone: "success", text: t("admin.automations.feedback.disabled") };
    case "timingSaved":
      return { tone: "success", text: t("admin.automations.feedback.timingSaved") };
    case "testSent":
      return {
        tone: "success",
        text: t("admin.automations.feedback.testSent", {
          recipient: state.values?.recipient ?? "•••••",
          channel: channelLabel(state.values?.channel),
          template: state.values?.template ?? "",
        }),
      };
    case "validation":
      return { tone: "error", text: t("admin.automations.feedback.validation") };
    case "notFound":
      return { tone: "error", text: t("admin.automations.feedback.notFound") };
    case "forbidden":
      return { tone: "error", text: t("admin.automations.feedback.forbidden") };
    case "unavailable":
      return { tone: "error", text: t("admin.automations.feedback.unavailable") };
    case "noContact":
      return { tone: "error", text: t("admin.automations.feedback.noContact") };
    case "channelUnavailable":
      return { tone: "error", text: t("admin.automations.feedback.channelUnavailable") };
    case "sendFailed":
      return {
        tone: "error",
        text:
          state.values?.reason === undefined
            ? t("admin.automations.feedback.sendFailedNoReason")
            : t("admin.automations.feedback.sendFailed", { reason: state.values.reason }),
      };
  }
}

/** Inline result of an Automations action; `role` comes from the Alert variant. */
export function AutomationFeedback({ state }: { state: AutomationActionState }) {
  const message = automationMessage(state);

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
