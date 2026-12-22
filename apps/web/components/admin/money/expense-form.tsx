"use client";

import { useActionState, useState } from "react";

import { createExpenseAction } from "@/app/admin/money-actions";
import { initialMoneyActionState } from "@/app/admin/money-action-state";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_EXPENSE_CATEGORY_LENGTH, MAX_EXPENSE_NOTE_LENGTH } from "@/lib/admin/money-schemas";
import { t } from "@/lib/messages";

import { actionErrorMessage, actionSuccessMessage } from "./money-action-message";

/**
 * Record-an-expense form (docs/UX-JOURNEYS.md §6.5, owner only).
 *
 * The rupee text is sent as typed; the server action turns it into integer
 * paise with Zod. Values are controlled on purpose: React resets a form after
 * its action runs, and an error must keep what the owner typed
 * (docs/UX-JOURNEYS.md §7.1).
 */
export function ExpenseForm({ day }: { day: string }) {
  const [state, formAction, pending] = useActionState(createExpenseAction, initialMoneyActionState);
  const [spentOn, setSpentOn] = useState(day);
  const [category, setCategory] = useState("");
  const [amountRupees, setAmountRupees] = useState("");
  const [note, setNote] = useState("");

  const error = actionErrorMessage(state);
  const success = actionSuccessMessage(state);
  const fieldError = (name: string) => state.fieldErrors?.[name];

  const describedBy = (name: string, hintId: string, errorId: string) =>
    fieldError(name) === undefined ? hintId : `${hintId} ${errorId}`;

  return (
    <section
      aria-labelledby="expense-form-title"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5"
    >
      <h3 id="expense-form-title" className="font-heading text-h3 text-foreground">
        {t("admin.money.expenses.form.title")}
      </h3>

      <form action={formAction} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="expense-date">{t("admin.money.expenses.form.dateLabel")}</Label>
            <Input
              id="expense-date"
              name="spentOn"
              type="date"
              value={spentOn}
              onChange={(event) => setSpentOn(event.target.value)}
              aria-invalid={fieldError("spentOn") === undefined ? undefined : true}
              aria-describedby={describedBy("spentOn", "expense-date-hint", "expense-date-error")}
            />
            <p id="expense-date-hint" className="text-caption text-muted-foreground">
              {t("admin.money.date.hint")}
            </p>
            {fieldError("spentOn") === undefined ? null : (
              <p id="expense-date-error" className="text-caption text-destructive">
                {fieldError("spentOn")}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="expense-category">{t("admin.money.expenses.form.categoryLabel")}</Label>
            <Input
              id="expense-category"
              name="category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              maxLength={MAX_EXPENSE_CATEGORY_LENGTH}
              autoComplete="off"
              aria-invalid={fieldError("category") === undefined ? undefined : true}
              aria-describedby={describedBy(
                "category",
                "expense-category-hint",
                "expense-category-error",
              )}
            />
            <p id="expense-category-hint" className="text-caption text-muted-foreground">
              {t("admin.money.expenses.form.categoryHint")}
            </p>
            {fieldError("category") === undefined ? null : (
              <p id="expense-category-error" className="text-caption text-destructive">
                {fieldError("category")}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="expense-amount">{t("admin.money.expenses.form.amountLabel")}</Label>
            <Input
              id="expense-amount"
              name="amountRupees"
              inputMode="decimal"
              value={amountRupees}
              onChange={(event) => setAmountRupees(event.target.value)}
              autoComplete="off"
              aria-invalid={fieldError("amountRupees") === undefined ? undefined : true}
              aria-describedby={describedBy(
                "amountRupees",
                "expense-amount-hint",
                "expense-amount-error",
              )}
              className="sm:max-w-xs"
            />
            <p id="expense-amount-hint" className="text-caption text-muted-foreground">
              {t("admin.money.expenses.form.amountHint")}
            </p>
            {fieldError("amountRupees") === undefined ? null : (
              <p id="expense-amount-error" className="text-caption text-destructive">
                {fieldError("amountRupees")}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="expense-note">{t("admin.money.expenses.form.noteLabel")}</Label>
            <textarea
              id="expense-note"
              name="note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={MAX_EXPENSE_NOTE_LENGTH}
              rows={3}
              aria-invalid={fieldError("note") === undefined ? undefined : true}
              aria-describedby={describedBy("note", "expense-note-hint", "expense-note-error")}
              className="min-h-24 w-full rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive"
            />
            <p id="expense-note-hint" className="text-caption text-muted-foreground">
              {t("admin.money.expenses.form.noteHint")}
            </p>
            {fieldError("note") === undefined ? null : (
              <p id="expense-note-error" className="text-caption text-destructive">
                {fieldError("note")}
              </p>
            )}
          </div>
        </div>

        <div>
          <Button type="submit" disabled={pending}>
            {pending
              ? t("admin.money.expenses.form.pending")
              : t("admin.money.expenses.form.submit")}
          </Button>
        </div>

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
      </form>
    </section>
  );
}
