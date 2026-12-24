"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarClock, X } from "lucide-react";
import { changeAtDeskAction, moveOptionsAction } from "@/app/admin/desk-actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  addDays,
  formatDateInZone,
  formatDateKey,
  formatTimeInZone,
  localDateKey,
} from "@/lib/datetime";
import { t } from "@/lib/messages";
import type { TodayAppointment } from "@/lib/server/admin-today";

type Edit = {
  appointment: TodayAppointment;
  kind: "reschedule" | "cancel";
  trigger: HTMLButtonElement;
};
type Result = Awaited<ReturnType<typeof changeAtDeskAction>>;
type Options = Awaited<ReturnType<typeof moveOptionsAction>>;
const OpenEdit = createContext<(edit: Edit) => void>(() => {});

export function DeskButtons({ appointment }: { appointment: TodayAppointment }) {
  const open = useContext(OpenEdit);
  return (
    <div className="flex flex-wrap gap-2 border-t border-border pt-2">
      <Button
        size="sm"
        variant="outline"
        onClick={(event) => open({ appointment, kind: "reschedule", trigger: event.currentTarget })}
      >
        <CalendarClock aria-hidden="true" className="size-4" />
        {t("admin.today.change.move")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="text-destructive"
        onClick={(event) => open({ appointment, kind: "cancel", trigger: event.currentTarget })}
      >
        {t("admin.today.change.cancel")}
      </Button>
    </div>
  );
}

// Keep the dialog and result above the list. A successful move can remove its card.
export function DeskChanges({
  children,
  today,
  zone,
  day,
}: {
  children: ReactNode;
  today: string;
  zone: string;
  day: string;
}) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [notice, setNotice] = useState<NonNullable<Result["success"]> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Result["error"]>();
  const [date, setDate] = useState(day);
  const [slot, setSlot] = useState("");
  const [retry, setRetry] = useState(0);
  const [options, setOptions] = useState<Options | null>(null);

  function open(next: Edit) {
    setDate(day);
    setSlot("");
    setError(undefined);
    setOptions(null);
    setNotice(null);
    setEdit(next);
  }

  useEffect(() => {
    if (!edit || edit.kind !== "reschedule" || !date) return;
    let active = true;
    void moveOptionsAction(reference(edit.appointment), date).then(
      (result) => {
        if (active) setOptions(result);
      },
      () => {
        if (active) setOptions({ error: "unavailable" });
      },
    );
    return () => {
      active = false;
    };
  }, [edit, date, retry]);

  function resetOptions(nextDate: string) {
    setSlot("");
    setOptions(null);
    setError(undefined);
    setDate(nextDate);
    setRetry((value) => value + 1);
  }

  async function save() {
    if (!edit || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const result = await changeAtDeskAction(
        reference(edit.appointment),
        edit.kind === "cancel" ? { kind: "cancel" } : { kind: "reschedule", startsAt: slot },
      );
      if (result.success) {
        setNotice(result.success);
        setEdit(null);
      } else {
        setError(result.error);
      }
    } catch {
      setError("unavailable");
    } finally {
      setSaving(false);
    }
  }

  const failure = error ?? options?.error;
  const row = edit?.appointment;
  const moving = edit?.kind === "reschedule";
  const movedDate = notice ? localDateKey(notice.startsAt, zone) : "";
  return (
    <OpenEdit.Provider value={open}>
      {notice && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-accent p-3 text-small"
        >
          <span className="flex-1">
            {t(`admin.today.change.${notice.outcome}`, {
              date: formatDateInZone(notice.startsAt, zone),
              time: formatTimeInZone(notice.startsAt, zone),
            })}
          </span>
          {notice.outcome === "moved" && movedDate !== day && (
            <Link
              className="inline-flex min-h-touch items-center font-medium underline"
              href={`/admin?date=${movedDate}`}
            >
              {t("admin.today.change.view")}
            </Link>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("admin.today.change.dismiss")}
            onClick={() => setNotice(null)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      )}
      {children}
      {edit && row && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !saving) setEdit(null);
          }}
        >
          <DialogContent
            showCloseButton={!saving}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (edit.trigger.isConnected) edit.trigger.focus();
              else document.getElementById("schedule-date")?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t(moving ? "admin.today.change.moveTitle" : "admin.today.change.cancelTitle")}
              </DialogTitle>
              <DialogDescription>
                {row.customerName ?? t("admin.today.unknownCustomer")} · {row.customerMobile}
                <br />
                {row.services.join(" + ")} · {row.staffName ?? t("admin.today.unknownBarber")}
                <br />
                {formatDateInZone(row.startsAt, zone)} · {formatTimeInZone(row.startsAt, zone)}
              </DialogDescription>
            </DialogHeader>
            {moving ? (
              <>
                <label className="flex flex-col gap-2 text-label" htmlFor="desk-change-date">
                  {t("admin.today.change.newDate")}
                  <Input
                    id="desk-change-date"
                    type="date"
                    value={date}
                    min={today}
                    max={addDays(today, 30)}
                    disabled={saving}
                    onChange={(e) => resetOptions(e.target.value)}
                  />
                </label>
                <fieldset disabled={saving} className="grid min-w-0 gap-2">
                  <legend className="mb-2 text-label">{t("admin.today.change.chooseTime")}</legend>
                  {date && !options && <p role="status">{t("admin.today.change.loading")}</p>}
                  {options?.slots?.length === 0 && (
                    <p role="status">{t("admin.today.change.empty")}</p>
                  )}
                  {options?.slots && (
                    <div className="grid max-h-52 grid-cols-3 gap-2 overflow-y-auto p-1">
                      {options.slots.map((time) => (
                        <Button
                          key={time}
                          size="sm"
                          className="px-1 tabular-nums"
                          variant={time === slot ? "primary" : "outline"}
                          aria-pressed={time === slot}
                          onClick={() => setSlot(time)}
                        >
                          {formatTimeInZone(time, zone)}
                        </Button>
                      ))}
                    </div>
                  )}
                  {slot && (
                    <p className="text-small font-medium" role="status">
                      {t("admin.today.change.selected", {
                        date: formatDateKey(date),
                        time: formatTimeInZone(slot, zone),
                      })}
                    </p>
                  )}
                </fieldset>
              </>
            ) : (
              <p className="text-small">{t("admin.today.change.warning")}</p>
            )}
            {failure && (
              <p role="alert" className="text-small text-destructive">
                {t(`admin.today.change.${failure}`)}
              </p>
            )}
            {moving && (failure === "taken" || failure === "unavailable") && (
              <Button variant="outline" onClick={() => resetOptions(date)}>
                {t("admin.today.change.retry")}
              </Button>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" disabled={saving} onClick={() => setEdit(null)}>
                {t("admin.today.change.keep")}
              </Button>
              <Button
                variant={moving ? "primary" : "destructive"}
                onClick={save}
                disabled={saving || !!failure || (moving && !slot)}
              >
                {t(
                  saving
                    ? "admin.today.change.saving"
                    : moving
                      ? "admin.today.change.confirmMove"
                      : "admin.today.change.confirm",
                )}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </OpenEdit.Provider>
  );
}

function reference(row: TodayAppointment) {
  return { id: row.id, staffId: row.staffId, expectedStart: row.startsAt };
}
