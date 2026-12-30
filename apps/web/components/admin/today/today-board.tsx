import { CollectPayment } from "@/components/admin/money/collect-payment";
import { refreshTodayAction } from "@/app/admin/today-actions";
import { AppointmentActions } from "@/components/admin/today/appointment-actions";
import { DeskButtons, DeskChanges } from "@/components/admin/today/desk-changes";
import { PhoneBookingDialog } from "@/components/admin/today/phone-booking-dialog";
import { StatusBadge } from "@/components/admin/today/today-ui";
import { WalkinPanel } from "@/components/admin/today/walkin-panel";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { can } from "@/lib/admin/permissions";
import { Input } from "@/components/ui/input";
import { addDays, formatTimeInZone } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { t, type MessageKey } from "@/lib/messages";
import type { TodayAppointment, TodayBoard } from "@/lib/server/admin-today";

import { appointmentStatusPresentation } from "./status";

const SOURCE_LABEL_KEYS: Record<string, MessageKey> = {
  online: "admin.today.source.online",
  phone: "admin.today.source.phone",
  walk_in: "admin.today.source.walk_in",
  admin: "admin.today.source.admin",
};

const PAYMENT_LABEL_KEYS: Record<TodayAppointment["paymentState"], MessageKey> = {
  review: "admin.today.payment.review",
  unpaid: "admin.today.payment.unpaid",
  pending: "admin.today.payment.pending",
  paid: "admin.today.payment.paid",
  refunded: "admin.today.payment.refunded",
  failed: "admin.today.payment.failed",
  hidden: "admin.today.payment.hidden",
};

/**
 * Today (docs/UX-JOURNEYS.md §6.1): one h1, the day per barber as a timeline,
 * and the walk-in queue. Mobile-first: columns stack at 360 px and become a
 * grid on wide screens; every action keeps a 44 px target. All values are
 * server-rendered - the client only submits actions.
 */
export function TodayBoard({ board }: { board: TodayBoard }) {
  const hasAppointments = board.columns.some((column) => column.appointments.length > 0);
  const future = board.dateKey !== board.todayKey;
  const desk = can(board.role, "today.appointment_change");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t(future ? "admin.today.schedule" : "admin.today.title")}
        </h1>
        <p className="text-body text-muted-foreground">{board.dateLabel}</p>
        <p className="text-small text-muted-foreground">
          {t(future ? "admin.today.futureHint" : "admin.today.intro")}
        </p>
        {board.can.viewAllBarbers ? null : (
          <p className="text-small text-muted-foreground">{t("admin.today.barberOnlyNote")}</p>
        )}
      </div>

      {desk && (
        <form method="get" action="/admin" className="flex flex-wrap items-end gap-2">
          <label htmlFor="schedule-date" className="flex min-w-0 flex-col gap-1 text-label">
            {t("admin.today.dateFilter")}
            <Input
              key={board.dateKey}
              id="schedule-date"
              type="date"
              name="date"
              min={board.todayKey}
              max={addDays(board.todayKey, 30)}
              defaultValue={board.dateKey}
              required
            />
          </label>
          <Button type="submit" size="sm" variant="outline">
            {t("admin.today.showDate")}
          </Button>
          {future && (
            <Button asChild variant="ghost" size="sm">
              <a href="/admin">{t("admin.today.backToday")}</a>
            </Button>
          )}
        </form>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {board.can.phoneBooking ? (
          <PhoneBookingDialog
            services={board.services}
            barbers={board.barbers}
            dateKey={board.dateKey}
            catalogueAvailable={board.catalogueAvailable}
          />
        ) : null}
        <form action={refreshTodayAction}>
          <Button type="submit" variant="outline" size="sm">
            {t("admin.today.refresh")}
          </Button>
        </form>
      </div>

      {board.attentionCount > 0 ? (
        <Alert variant="notice">
          <AlertTitle>
            {t(
              board.attentionCount === 1 ? "admin.today.lateCount" : "admin.today.lateCountOther",
              {
                count: board.attentionCount,
              },
            )}
          </AlertTitle>
        </Alert>
      ) : null}

      <DeskChanges
        key={board.dateKey}
        day={board.dateKey}
        today={board.todayKey}
        zone={board.timeZone}
      >
        {hasAppointments ? (
          <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
            {board.columns.map((column) => (
              <section
                key={column.staffId}
                aria-labelledby={`barber-${column.staffId}`}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5"
              >
                <h2
                  id={`barber-${column.staffId}`}
                  className="font-heading text-h2 text-foreground"
                >
                  {column.staffName ?? t("admin.today.unknownBarber")}
                </h2>

                {column.appointments.length === 0 ? (
                  <p className="text-small text-muted-foreground">{t("admin.today.columnEmpty")}</p>
                ) : (
                  <ol className="flex flex-col gap-3">
                    {column.appointments.map((appointment) => (
                      <li key={appointment.id}>
                        <AppointmentCard
                          appointment={appointment}
                          timeZone={board.timeZone}
                          future={future}
                          editable={
                            desk &&
                            appointment.status === "confirmed" &&
                            Date.parse(appointment.startsAt) > Date.parse(board.nowIso)
                          }
                        />
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            ))}
          </div>
        ) : (
          <EmptyState
            title={t(future ? "admin.today.emptyFuture" : "admin.today.emptyTitle")}
            description={t(future ? "admin.today.emptyFutureHint" : "admin.today.emptyDescription")}
          />
        )}
      </DeskChanges>
      {!future && (
        <WalkinPanel
          queue={board.queue}
          barbers={board.barbers}
          canManage={board.can.manageWalkins}
          timeZone={board.timeZone}
        />
      )}
    </div>
  );
}

function AppointmentCard({
  appointment,
  timeZone,
  future,
  editable,
}: {
  appointment: TodayAppointment;
  timeZone: string;
  future: boolean;
  editable: boolean;
}) {
  return (
    <article
      aria-labelledby={`appointment-${appointment.id}`}
      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <time
          dateTime={appointment.startsAt}
          className="text-label font-medium text-foreground tabular-nums"
        >
          {formatTimeInZone(appointment.startsAt, timeZone)}
        </time>
        <StatusBadge presentation={appointmentStatusPresentation(appointment.status)} />
        {appointment.needsAttention ? (
          <span className="text-caption font-medium text-destructive">
            {t("admin.today.lateBadge")}
          </span>
        ) : null}
      </div>

      <h3
        id={`appointment-${appointment.id}`}
        className="font-sans text-body font-medium text-foreground"
      >
        {appointment.customerName ?? t("admin.today.unknownCustomer")}{" "}
        <span className="text-small font-normal text-muted-foreground">
          {appointment.customerMobile}
        </span>
      </h3>

      <p className="text-small text-muted-foreground">
        {appointment.services.length > 0
          ? appointment.services.join(" + ")
          : t("admin.today.serviceFallback")}{" "}
        · <span className="tabular-nums">{formatPaise(appointment.pricePaise)}</span>
      </p>

      <p className="text-caption text-muted-foreground">
        {t("admin.today.sourceLabel", {
          source: t(SOURCE_LABEL_KEYS[appointment.source] ?? "admin.today.source.other"),
        })}{" "}
        ·{" "}
        <span
          className={
            appointment.paymentState === "paid"
              ? "rounded-full bg-emerald-50 px-2 py-1 font-medium text-emerald-900"
              : "font-medium"
          }
        >
          {t(PAYMENT_LABEL_KEYS[appointment.paymentState])}
        </span>
      </p>

      {!future && <AppointmentActions appointmentId={appointment.id} status={appointment.status} />}
      {!future &&
        appointment.balancePaise !== undefined &&
        appointment.balancePaise > 0 &&
        (appointment.paymentState === "unpaid" || appointment.paymentState === "failed") &&
        ["confirmed", "checked_in", "in_service", "completed"].includes(appointment.status) && (
          <CollectPayment
            key={appointment.balancePaise}
            appointmentId={appointment.id}
            customer={appointment.customerName ?? t("admin.today.unknownCustomer")}
            balancePaise={appointment.balancePaise}
          />
        )}
      {editable && <DeskButtons appointment={appointment} />}
    </article>
  );
}
