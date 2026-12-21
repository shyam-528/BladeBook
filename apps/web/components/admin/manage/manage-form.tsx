"use client";

import * as React from "react";
import { useActionState, useEffect, useState } from "react";

import { initialManageActionState, type ManageActionState } from "@/app/admin/manage-action-state";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { t } from "@/lib/messages";
import { cn } from "@/lib/utils";

import { ManageFeedback } from "./manage-feedback";

/** The shape every Manage server action shares. */
export type ManageFormAction = (
  previous: ManageActionState,
  formData: FormData,
) => Promise<ManageActionState>;

const fieldClass =
  "min-h-touch w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive";

export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(fieldClass, className)} {...props} />;
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea className={cn(fieldClass, "min-h-24 py-2", className)} {...props} />;
}

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: (props: {
    id: string;
    "aria-invalid"?: true;
    "aria-describedby"?: string;
  }) => React.ReactNode;
}

/**
 * Label + control + hint + error, wired for screen readers: the error and hint
 * are referenced by the control through aria-describedby and an invalid
 * control also gets aria-invalid (never colour alone).
 */
export function Field({ id, label, hint, error, children }: FieldProps) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter((value): value is string => value !== null)
    .join(" ");

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children({
        id,
        ...(error ? { "aria-invalid": true as const } : {}),
        ...(describedBy === "" ? {} : { "aria-describedby": describedBy }),
      })}
      {hint ? (
        <p id={`${id}-hint`} className="text-caption text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-caption text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * CheckboxField is controlled (its tick is drawn from `checked`), so each box
 * keeps its own state. The component mounts fresh when a dialog opens, which
 * resets it to the row's saved value.
 */
export function CheckboxInput({
  id,
  name,
  label,
  hint,
  defaultChecked = false,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  defaultChecked?: boolean;
}) {
  const [checked, setChecked] = useState(defaultChecked);

  return (
    <CheckboxField
      id={id}
      name={name}
      label={label}
      hint={hint}
      checked={checked}
      onChange={(event) => setChecked(event.target.checked)}
    />
  );
}

interface ManageFormDialogProps {
  triggerLabel: string;
  /** Accessible name when the visible label repeats (for example many "Edit" buttons). */
  triggerAriaLabel?: string;
  title: string;
  description?: string;
  action: ManageFormAction;
  submitLabel: string;
  children: (state: ManageActionState) => React.ReactNode;
  wide?: boolean;
}

/**
 * A dialog wrapping one create/edit form. The form body only mounts while the
 * dialog is open, so a reopened form starts clean and shows the row's values.
 */
export function ManageFormDialog({
  triggerLabel,
  triggerAriaLabel,
  title,
  description,
  action,
  submitLabel,
  children,
  wide = false,
}: ManageFormDialogProps) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label={triggerAriaLabel}>
          {triggerLabel}
        </Button>
      </DialogTrigger>
      {open ? (
        <DialogContent className={wide ? "max-w-xl" : "max-w-lg"}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          <ManageFormBody
            action={action}
            submitLabel={submitLabel}
            onDone={() => setOpen(false)}
          >
            {children}
          </ManageFormBody>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function ManageFormBody({
  action,
  submitLabel,
  onDone,
  children,
}: {
  action: ManageFormAction;
  submitLabel: string;
  onDone: () => void;
  children: (state: ManageActionState) => React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, initialManageActionState);

  useEffect(() => {
    if (state.outcome === "success") {
      onDone();
    }
  }, [state, onDone]);

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      {children(state)}
      <ManageFeedback state={state} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("admin.manage.common.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner label="" /> : null}
          {pending ? t("admin.manage.common.saving") : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

interface ConfirmActionButtonProps {
  action: ManageFormAction;
  /** Hidden form fields: the row id and, for toggles, the target state. */
  hiddenFields: Record<string, string>;
  triggerLabel: string;
  /** Accessible name when the visible label repeats across rows. */
  triggerAriaLabel?: string;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
}

/**
 * A destructive or state-changing action behind a confirmation dialog. The
 * server action still re-checks the owner role and the row, so the dialog is
 * a safety net for the owner, never the security boundary.
 */
export function ConfirmActionButton({
  action,
  hiddenFields,
  triggerLabel,
  triggerAriaLabel,
  title,
  description,
  confirmLabel,
  destructive = false,
}: ConfirmActionButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant={destructive ? "destructive" : "outline"}
          aria-label={triggerAriaLabel}
        >
          {triggerLabel}
        </Button>
      </DialogTrigger>
      {open ? (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <ConfirmBody
            action={action}
            hiddenFields={hiddenFields}
            confirmLabel={confirmLabel}
            destructive={destructive}
            onDone={() => setOpen(false)}
          />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function ConfirmBody({
  action,
  hiddenFields,
  confirmLabel,
  destructive,
  onDone,
}: {
  action: ManageFormAction;
  hiddenFields: Record<string, string>;
  confirmLabel: string;
  destructive: boolean;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useActionState(action, initialManageActionState);

  useEffect(() => {
    if (state.outcome === "success") {
      onDone();
    }
  }, [state, onDone]);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {Object.entries(hiddenFields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <ManageFeedback state={state} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("admin.manage.common.cancel")}
        </Button>
        <Button type="submit" variant={destructive ? "destructive" : "primary"} disabled={pending}>
          {pending ? <Spinner label="" /> : null}
          {pending ? t("admin.manage.common.saving") : confirmLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
