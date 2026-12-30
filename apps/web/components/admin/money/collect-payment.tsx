"use client";

import { useActionState, useState } from "react";
import { Banknote, CircleCheck, Smartphone, Wallet } from "lucide-react";
import { collectPaymentAction } from "@/app/admin/today-actions";
import { Button } from "@/components/ui/button";
import { formatPaise } from "@/lib/money";
import { t } from "@/lib/messages";

type Props = { appointmentId: string; balancePaise: number; customer: string };

export function CollectPayment(props: Props) {
  const [open, setOpen] = useState(false);
  return open ? (
    <ReceiptForm {...props} close={() => setOpen(false)} />
  ) : (
    <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
      <Wallet aria-hidden size={16} />
      {t("admin.receipt.collect", { amount: formatPaise(props.balancePaise) })}
    </Button>
  );
}

function ReceiptForm({
  appointmentId,
  balancePaise,
  customer,
  close,
}: Props & { close: () => void }) {
  const [method, setMethod] = useState<"cash" | "upi" | null>(null);
  const [result, action, pending] = useActionState(collectPaymentAction, null);
  const done = result === "recorded" || result === "already";
  if (done)
    return (
      <p role="status" className="flex items-center gap-2 text-small font-medium">
        <CircleCheck size={16} aria-hidden />
        {t(result === "recorded" ? "admin.receipt.recorded" : "admin.receipt.already")}
      </p>
    );
  return (
    <form
      action={action}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3 text-left text-foreground"
    >
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <input type="hidden" name="expectedPaise" value={balancePaise} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-words text-small font-medium">{customer}</span>
        <strong className="text-body tabular-nums">{formatPaise(balancePaise)}</strong>
      </div>
      <fieldset disabled={pending}>
        <legend className="mb-2 text-caption text-muted-foreground">
          {t("admin.receipt.method")}
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {(["cash", "upi"] as const).map((value) => {
            const Icon = value === "cash" ? Banknote : Smartphone;
            return (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2 text-small font-medium has-checked:border-foreground has-checked:bg-foreground has-checked:text-background has-focus-visible:ring-2 has-focus-visible:ring-ring"
              >
                <input
                  className="sr-only"
                  name="method"
                  type="radio"
                  value={value}
                  checked={method === value}
                  required
                  onChange={() => setMethod(value)}
                />
                <Icon size={17} aria-hidden />
                {t(value === "cash" ? "admin.money.methods.cash" : "admin.money.methods.upi")}
              </label>
            );
          })}
        </div>
      </fieldset>
      <p className="text-caption text-muted-foreground">
        {t(method === "upi" ? "admin.receipt.verifyUpi" : "admin.receipt.verify")}
      </p>
      {result && (
        <p role="alert" className="text-small text-destructive">
          {t(`admin.receipt.${result}`)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          type="submit"
          disabled={
            pending ||
            !method ||
            result === "review" ||
            result === "forbidden" ||
            result === "invalid"
          }
        >
          {t(pending ? "admin.receipt.saving" : "admin.receipt.confirm")}
        </Button>
        <Button size="sm" type="button" variant="ghost" disabled={pending} onClick={close}>
          {t("admin.receipt.cancel")}
        </Button>
      </div>
    </form>
  );
}
