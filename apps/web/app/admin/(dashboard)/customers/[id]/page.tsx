import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CustomerMobileReveal } from "@/components/admin/customers/customer-mobile-reveal";
import { CustomerNoteCard } from "@/components/admin/customers/customer-note-card";
import { appointmentStatusPresentation } from "@/components/admin/today/status";
import { StatusBadge } from "@/components/admin/today/today-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { requireAdminArea } from "@/lib/admin/auth";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatDateLongInZone, formatTimeInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import {
  loadCustomerDetail,
  type CustomerAppointment,
  type CustomerConsentState,
} from "@/lib/server/admin-customers";

export const metadata: Metadata = {
  title: t("admin.customers.detail.metaTitle"),
};

export const instant = false;

/** "Wednesday 10 December 2026 at 10:30 AM", in the shop zone. */
function formatStamp(instant: string): string {
  return t("admin.customers.detail.appointmentDate", {
    date: formatDateLongInZone(instant, SHOP_TIME_ZONE),
    time: formatTimeInZone(instant, SHOP_TIME_ZONE),
  });
}

function ConsentRow({ label, consent }: { label: string; consent: CustomerConsentState }) {
  const granted = consent.grantedAt === null ? null : formatStamp(consent.grantedAt);
  const revoked = consent.revokedAt === null ? null : formatStamp(consent.revokedAt);

  return (
    <li className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-small font-medium text-foreground">{label}</span>
        <Badge variant={consent.granted ? "brass" : "muted"}>
          {consent.granted
            ? t("admin.customers.detail.consentOn")
            : t("admin.customers.detail.consentOff")}
        </Badge>
      </div>
      {consent.granted && granted !== null ? (
        <p className="text-caption text-muted-foreground">
          {t("admin.customers.detail.consentGranted", { date: granted })}
        </p>
      ) : null}
      {!consent.granted && revoked !== null ? (
        <p className="text-caption text-muted-foreground">
          {t("admin.customers.detail.consentRevoked", { date: revoked })}
        </p>
      ) : null}
      {!consent.granted && granted !== null ? (
        <p className="text-caption text-muted-foreground">
          {t("admin.customers.detail.consentLastGranted", { date: granted })}
        </p>
      ) : null}
      {!consent.granted && granted === null && revoked === null ? (
        <p className="text-caption text-muted-foreground">
          {t("admin.customers.detail.consentNever")}
        </p>
      ) : null}
    </li>
  );
}

function AppointmentList({
  appointments,
  empty,
}: {
  appointments: CustomerAppointment[];
  empty: string;
}) {
  if (appointments.length === 0) {
    return <p className="text-small text-muted-foreground">{empty}</p>;
  }

  return (
    <ul className="flex flex-col gap-2">
      {appointments.map((appointment) => (
        <li
          key={appointment.id}
          className="flex flex-col gap-1 rounded-lg border border-border bg-card p-3 text-card-foreground"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-small font-medium text-foreground">
              {appointment.services.length > 0
                ? appointment.services.join(", ")
                : t("admin.customers.detail.servicesFallback")}
            </p>
            <StatusBadge presentation={appointmentStatusPresentation(appointment.status)} />
          </div>
          <p className="text-caption text-muted-foreground">{formatStamp(appointment.startsAt)}</p>
          <p className="text-caption text-muted-foreground">
            {t("admin.customers.detail.barber", {
              name: appointment.staffName ?? t("admin.customers.detail.barberUnknown"),
            })}{" "}
            · {t("admin.customers.detail.price", { price: formatPaise(appointment.pricePaise) })}
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Customer detail (docs/UX-JOURNEYS.md §6.3): visit history, upcoming
 * bookings, consent with timestamps and the no-show count. The mobile stays
 * masked; the reveal is a separate audited action. Style notes are the
 * existing `customers.notes` column, not a new field.
 */
export default async function AdminCustomerDetailPage({
  params,
}: PageProps<"/admin/customers/[id]">) {
  const actor = await requireAdminArea("customers");
  const { id } = await params;
  const result = await loadCustomerDetail(actor, id);

  if (result.status === "error") {
    if (result.error.code === "NOT_FOUND") {
      notFound();
    }

    const forbidden = result.error.code === "FORBIDDEN";

    return (
      <div className="flex flex-col gap-6">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.customers.detail.metaTitle")}
        </h1>
        <ErrorState
          title={
            forbidden
              ? t("admin.customers.states.forbiddenTitle")
              : t("admin.customers.detail.errorTitle")
          }
          description={
            forbidden
              ? t("admin.customers.states.forbiddenDescription")
              : t("admin.customers.detail.errorDescription")
          }
          action={
            forbidden ? undefined : (
              <Button asChild variant="outline">
                <Link href={`/admin/customers/${id}`}>{t("admin.customers.detail.retry")}</Link>
              </Button>
            )
          }
        />
      </div>
    );
  }

  const customer = result.data;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link href="/admin/customers">{t("admin.customers.detail.back")}</Link>
        </Button>
      </div>

      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 break-words text-foreground sm:text-display">
          {customer.fullName}
        </h1>
        {customer.loginId && (
          <p className="break-all font-mono text-small text-muted-foreground">
            @{customer.loginId}
          </p>
        )}
        <CustomerMobileReveal
          customerId={customer.id}
          maskedMobile={customer.mobileMasked}
          canReveal={customer.canRevealMobile}
        />
        <dl className="grid grid-cols-1 gap-2 text-small min-[400px]:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">{t("admin.customers.detail.lastVisit")}</dt>
            <dd className="text-foreground">
              {customer.lastVisitAt === null
                ? t("admin.customers.detail.noVisits")
                : formatDateLongInZone(customer.lastVisitAt, SHOP_TIME_ZONE)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("admin.customers.detail.totalVisits")}</dt>
            <dd className="text-foreground">{customer.totalVisits}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("admin.customers.detail.noShows")}</dt>
            <dd className="text-foreground">{customer.noShowCount}</dd>
          </div>
        </dl>
      </header>

      <section
        aria-labelledby="customer-consent-heading"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5"
      >
        <h2 id="customer-consent-heading" className="font-heading text-h3 text-foreground">
          {t("admin.customers.detail.consentTitle")}
        </h2>
        <ul className="flex flex-col gap-3">
          <ConsentRow
            label={t("admin.customers.detail.consentBooking")}
            consent={customer.consent.booking}
          />
          <ConsentRow
            label={t("admin.customers.detail.consentMarketing")}
            consent={customer.consent.marketing}
          />
        </ul>
      </section>

      <CustomerNoteCard
        customerId={customer.id}
        notes={customer.notes}
        canEdit={customer.canEditNotes}
      />

      <section aria-labelledby="customer-upcoming-heading" className="flex flex-col gap-3">
        <h2 id="customer-upcoming-heading" className="font-heading text-h3 text-foreground">
          {t("admin.customers.detail.upcomingTitle")}
        </h2>
        <AppointmentList
          appointments={customer.upcoming}
          empty={t("admin.customers.detail.upcomingEmpty")}
        />
      </section>

      <section aria-labelledby="customer-history-heading" className="flex flex-col gap-3">
        <h2 id="customer-history-heading" className="font-heading text-h3 text-foreground">
          {t("admin.customers.detail.historyTitle")}
        </h2>
        <p className="text-caption text-muted-foreground">
          {t("admin.customers.detail.historyNote")}
        </p>
        <AppointmentList
          appointments={customer.history}
          empty={t("admin.customers.detail.historyEmpty")}
        />
      </section>
    </div>
  );
}
