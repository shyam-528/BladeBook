"use client";

import { useActionState, useState } from "react";

import { updateAutomationTimingAction } from "@/app/admin/automations-actions";
import {
  initialAutomationActionState,
  type AutomationActionState,
} from "@/app/admin/automations-action-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { t } from "@/lib/messages";

import { AutomationFeedback } from "./automation-feedback";

/**
 * Edits one rule's timing offset (minutes relative to its event).
 *
 * The browser input is only a convenience: the server action validates the
 * text with Zod and the service re-checks the exact bounds for this rule
 * before the write. The dialog closes only on a successful server result.
 */
export function TimingDialog({
  ruleId,
  name,
  offsetMinutes,
  bounds,
}: {
  ruleId: string;
  name: string;
  offsetMinutes: number | null;
  bounds: { min: number; max: number };
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (previous: AutomationActionState, form: FormData) => {
      const result = await updateAutomationTimingAction(previous, form);
      if (result.outcome === "success") setOpen(false);
      return result;
    },
    initialAutomationActionState,
  );
  const fieldId = `timing-${ruleId}`;
  const error = state.fieldErrors?.offsetMinutes;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t("admin.automations.list.timingEditLabel", { name })}
        >
          {t("admin.automations.list.timingEdit")}
        </Button>
      </DialogTrigger>
      {open ? (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("admin.automations.timing.title", { name })}</DialogTitle>
            <DialogDescription>{t("admin.automations.timing.description")}</DialogDescription>
          </DialogHeader>

          <form action={formAction} className="flex flex-col gap-4" noValidate>
            <input type="hidden" name="id" value={ruleId} />

            <div className="flex flex-col gap-2">
              <Label htmlFor={fieldId}>{t("admin.automations.timing.offset")}</Label>
              <Input
                id={fieldId}
                name="offsetMinutes"
                type="number"
                inputMode="numeric"
                step={1}
                min={bounds.min}
                max={bounds.max}
                defaultValue={offsetMinutes ?? 0}
                aria-invalid={error === undefined ? undefined : true}
                aria-describedby={`${fieldId}-hint${error === undefined ? "" : ` ${fieldId}-error`}`}
                required
              />
              <p id={`${fieldId}-hint`} className="text-caption text-muted-foreground">
                {t("admin.automations.timing.hint", { min: bounds.min, max: bounds.max })}
              </p>
              {error === undefined ? null : (
                <p id={`${fieldId}-error`} className="text-caption text-destructive">
                  {error}
                </p>
              )}
            </div>

            <AutomationFeedback state={state} />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t("admin.automations.timing.cancel")}
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Spinner label="" /> : null}
                {pending
                  ? t("admin.automations.timing.saving")
                  : t("admin.automations.timing.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
