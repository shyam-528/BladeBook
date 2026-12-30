"use client";

import { useActionState, useId, useState } from "react";

import { setAutomationEnabledAction } from "@/app/admin/automations-actions";
import {
  initialAutomationActionState,
  type AutomationActionState,
} from "@/app/admin/automations-action-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { t } from "@/lib/messages";
import { cn } from "@/lib/utils";

import { AutomationFeedback } from "./automation-feedback";

/**
 * The owner's on/off switch for one automation rule.
 *
 * A real submit button with role="switch" and aria-checked, plus the visible
 * words On/Off, so the state is never colour alone. The action re-checks the
 * owner role on the server; the switch only shows the server's value and an
 * error reverts to it because the page is not updated on failure.
 *
 * Turning off a critical rule (A1-A3) opens a confirmation that says what
 * customers will miss; the dialog's confirm button submits the same form.
 */
export function RuleSwitch({
  ruleId,
  name,
  isEnabled,
  isCritical,
}: {
  ruleId: string;
  name: string;
  isEnabled: boolean;
  isCritical: boolean;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (previous: AutomationActionState, form: FormData) => {
      const result = await setAutomationEnabledAction(previous, form);
      if (result.outcome === "success") setConfirmOpen(false);
      return result;
    },
    initialAutomationActionState,
  );
  const formId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const nextEnabled = !isEnabled;

  const face = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-[var(--duration-fast)]",
          isEnabled ? "border-ink bg-primary" : "border-input bg-muted",
        )}
      >
        <span
          className={cn(
            "absolute size-5 rounded-full bg-background shadow-sm transition-transform duration-[var(--duration-fast)]",
            isEnabled ? "translate-x-5" : "translate-x-0.5",
          )}
        />
      </span>
      <span className="text-small font-medium text-foreground">
        {isEnabled ? t("admin.automations.list.on") : t("admin.automations.list.off")}
      </span>
    </>
  );

  const switchClass =
    "inline-flex min-h-touch items-center gap-2 rounded-lg px-1 text-left transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60";

  return (
    <div className="flex flex-col gap-2">
      <form id={formId} action={formAction} aria-busy={pending}>
        <input type="hidden" name="id" value={ruleId} />
        <input type="hidden" name="isEnabled" value={nextEnabled ? "true" : "false"} />

        {isCritical && isEnabled ? (
          <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <DialogTrigger asChild>
              <button
                type="button"
                role="switch"
                aria-checked={isEnabled}
                aria-label={t("admin.automations.list.switchOn", { name })}
                disabled={pending}
                className={switchClass}
              >
                {face}
              </button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("admin.automations.list.confirmationTitle", { name })}</DialogTitle>
                <DialogDescription>
                  {t("admin.automations.list.confirmationBody")}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline">
                    {t("admin.automations.list.confirmationCancel")}
                  </Button>
                </DialogClose>
                <Button type="submit" form={formId} variant="destructive" disabled={pending}>
                  {pending ? <Spinner label="" /> : null}
                  {t("admin.automations.list.confirmationConfirm")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : (
          <button
            type="submit"
            role="switch"
            aria-checked={isEnabled}
            aria-label={
              isEnabled
                ? t("admin.automations.list.switchOn", { name })
                : t("admin.automations.list.switchOff", { name })
            }
            disabled={pending}
            className={switchClass}
          >
            {face}
          </button>
        )}
      </form>

      <AutomationFeedback state={state} />
    </div>
  );
}
