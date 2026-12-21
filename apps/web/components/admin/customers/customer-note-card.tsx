"use client";

import { useActionState, useState } from "react";

import { saveCustomerNoteAction } from "@/app/admin/customers-actions";
import { initialCustomerActionState } from "@/app/admin/customers-action-state";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { MAX_CUSTOMER_NOTE_LENGTH } from "@/lib/admin/customers";
import { t } from "@/lib/messages";

import { actionErrorMessage, actionSuccessMessage } from "./customer-action-message";

/**
 * Preferred style notes, stored on `customers.notes` (the schema has this
 * column; no migration is needed). The owner edits it; the receptionist reads
 * it - the database also only allows the owner to update a customer row.
 */
export function CustomerNoteCard({
  customerId,
  notes,
  canEdit,
}: {
  customerId: string;
  notes: string | null;
  canEdit: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    saveCustomerNoteAction,
    initialCustomerActionState,
  );
  // Controlled on purpose: React resets a form after its action runs, and an
  // error must keep what the owner typed (docs/UX-JOURNEYS.md §7.1).
  const [noteText, setNoteText] = useState(notes ?? "");

  const headingId = "customer-notes-heading";
  const fieldError = state.fieldErrors?.notes;
  const error = actionErrorMessage(state);
  const success = actionSuccessMessage(state);

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5"
    >
      <h2 id={headingId} className="font-heading text-h3 text-foreground">
        {t("admin.customers.detail.notesTitle")}
      </h2>

      {canEdit ? (
        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="customerId" value={customerId} />
          <div className="flex flex-col gap-2">
            <Label htmlFor="customer-style-notes">{t("admin.customers.detail.notesLabel")}</Label>
            <textarea
              id="customer-style-notes"
              name="notes"
              value={noteText}
              onChange={(event) => setNoteText(event.target.value)}
              maxLength={MAX_CUSTOMER_NOTE_LENGTH}
              rows={4}
              aria-describedby={
                fieldError === undefined
                  ? "customer-style-notes-hint"
                  : "customer-style-notes-hint customer-style-notes-error"
              }
              aria-invalid={fieldError === undefined ? undefined : true}
              className="min-h-24 w-full rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive"
            />
            <p id="customer-style-notes-hint" className="text-caption text-muted-foreground">
              {t("admin.customers.detail.notesHint")}
            </p>
            {fieldError === undefined ? null : (
              <p id="customer-style-notes-error" className="text-caption text-destructive">
                {fieldError}
              </p>
            )}
          </div>
          <div>
            <Button type="submit" size="sm" disabled={pending}>
              {pending
                ? t("admin.customers.detail.notesSaving")
                : t("admin.customers.detail.notesSave")}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-small whitespace-pre-wrap text-foreground">
          {notes ?? t("admin.customers.detail.notesEmpty")}
        </p>
      )}

      {canEdit ? null : (
        <p className="text-caption text-muted-foreground">
          {t("admin.customers.detail.notesReadOnly")}
        </p>
      )}

      {success === null ? null : (
        <Alert>
          <AlertTitle>{success}</AlertTitle>
        </Alert>
      )}

      {error === null ? null : (
        <Alert variant="destructive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      )}
    </section>
  );
}
