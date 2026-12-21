"use client";

import { useActionState } from "react";

import { appointmentStatusAction } from "@/app/admin/today-actions";
import { initialTodayActionState } from "@/app/admin/today-action-state";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  APPOINTMENT_ACTION_FROM,
  type AppointmentAction,
  type AppointmentStatus,
} from "@/lib/admin/today";
import { t, type MessageKey } from "@/lib/messages";

import { ActionFeedback } from "./today-ui";

const ACTION_LABEL_KEYS: Record<AppointmentAction, MessageKey> = {
  check_in: "admin.today.action.check_in",
  start: "admin.today.action.start",
  complete: "admin.today.action.complete",
  no_show: "admin.today.action.no_show",
};

const ACTION_ORDER: AppointmentAction[] = ["check_in", "start", "complete", "no_show"];

/**
 * Progress buttons for one appointment. One form: each button submits its own
 * action name, so the server reads the action from the pressed button and the
 * appointment id from the hidden field - never from an actor-supplied role.
 *
 * The button set comes from the same transition table the server enforces; the
 * server still decides (and answers a conflict if it changed in between).
 */
export function AppointmentActions({
  appointmentId,
  status,
}: {
  appointmentId: string;
  status: AppointmentStatus;
}) {
  const [state, formAction, pending] = useActionState(
    appointmentStatusAction,
    initialTodayActionState,
  );
  const actions = ACTION_ORDER.filter((action) => APPOINTMENT_ACTION_FROM[action].includes(status));

  if (actions.length === 0) {
    return null;
  }

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <div className="flex flex-wrap items-center gap-2">
        {actions.map((action) => (
          <Button
            key={action}
            type="submit"
            name="action"
            value={action}
            size="sm"
            variant={action === "no_show" ? "outline" : "primary"}
            disabled={pending}
            onClick={
              action === "no_show"
                ? (event) => {
                    if (!window.confirm(t("admin.today.noShowWarning"))) {
                      event.preventDefault();
                    }
                  }
                : undefined
            }
          >
            {t(ACTION_LABEL_KEYS[action])}
          </Button>
        ))}
        {pending ? <Spinner label="" /> : null}
      </div>
      <ActionFeedback state={state} />
    </form>
  );
}
