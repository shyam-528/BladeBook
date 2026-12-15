"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { AppointmentCard } from "@/components/account/appointment-card";
import { CancelDialog } from "@/components/account/cancel-dialog";
import { PreferencesForm } from "@/components/account/preferences-form";
import { RescheduleDialog } from "@/components/account/reschedule-dialog";
import { SignInForm, type CustomerSession } from "@/components/account/sign-in-form";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { apiGet, bearer, isUnauthorized } from "@/lib/api-client";
import { t } from "@/lib/messages";
import type { CatalogueService } from "@/lib/server/catalogue";
import type { MyAppointment, MyAppointments } from "@/lib/server/me";

/**
 * Session token storage: sessionStorage, not localStorage.
 *
 * The token is short-lived and there is no "stay signed in" promise, so it
 * should die with the tab. sessionStorage survives a reload (no silent
 * sign-out in the middle of a booking) but is cleared when the tab closes and
 * is not shared with other tabs - less exposure on a shared phone. The token
 * is also kept in React state for the current render tree.
 */
const SESSION_KEY = "bladebook.customerSession";

interface StoredSession {
  token: string;
  mobile: string;
}

function readStoredSession(): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);

    if (raw === null) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as Record<string, unknown>).token === "string" &&
      typeof (parsed as Record<string, unknown>).mobile === "string"
    ) {
      return {
        token: (parsed as Record<string, unknown>).token as string,
        mobile: (parsed as Record<string, unknown>).mobile as string,
      };
    }
  } catch {
    // A corrupt or unavailable storage is the same as not signed in.
  }

  return null;
}

function storeSession(session: StoredSession | null): void {
  try {
    if (session === null) {
      window.sessionStorage.removeItem(SESSION_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // Storage can be disabled; the in-memory session still works.
  }
}

export interface MyBookingsProps {
  /** Optional initial notice, e.g. from a link that could not be opened. */
  notice?: string;
}

/**
 * My bookings (docs/UX-JOURNEYS.md §5.1): mobile + OTP sign-in, upcoming and
 * history, reschedule and cancel, then name and message preferences.
 * Every price, status and time comes from the API.
 */
export function MyBookings({ notice: initialNotice }: MyBookingsProps = {}) {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [appointments, setAppointments] = useState<MyAppointments | null>(null);
  const [appointmentsState, setAppointmentsState] = useState<"loading" | "ok" | "error">("loading");
  const [refreshKey, setRefreshKey] = useState(0);
  const [banner, setBanner] = useState<string | null>(null);
  const [services, setServices] = useState<CatalogueService[]>([]);
  const [rescheduleTarget, setRescheduleTarget] = useState<MyAppointment | null>(null);
  const [cancelTarget, setCancelTarget] = useState<MyAppointment | null>(null);

  useEffect(() => {
    setSession(readStoredSession());
    setRestoring(false);
  }, []);

  const handleSessionInvalid = useCallback(() => {
    storeSession(null);
    setSession(null);
    setAppointments(null);
    setNotice(t("myBookings.sessionExpired"));
  }, []);

  useEffect(() => {
    if (session === null) {
      return;
    }

    const controller = new AbortController();

    setAppointmentsState("loading");

    void apiGet<MyAppointments>("/api/v1/me/appointments", {
      headers: bearer(session.token),
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      if (result.ok) {
        setAppointments(result.data);
        setAppointmentsState("ok");
      } else if (isUnauthorized(result)) {
        handleSessionInvalid();
      } else {
        setAppointmentsState("error");
      }
    });

    return () => controller.abort();
  }, [session, refreshKey, handleSessionInvalid]);

  useEffect(() => {
    if (session === null) {
      return;
    }

    void apiGet<{ services: CatalogueService[] }>("/api/v1/services").then((result) => {
      if (result.ok) {
        setServices(result.data.services);
      }
    });
  }, [session]);

  function handleSignedIn(next: CustomerSession) {
    storeSession(next);
    setSession(next);
    setNotice(null);
    setBanner(null);
  }

  function signOut() {
    storeSession(null);
    setSession(null);
    setAppointments(null);
    setBanner(null);
    setNotice(null);
  }

  function handleChanged(message: string) {
    setBanner(message);
    setRefreshKey((key) => key + 1);
  }

  if (restoring) {
    return (
      <p role="status" className="text-small text-muted-foreground">
        {t("myBookings.loading")}
      </p>
    );
  }

  if (session === null) {
    return <SignInForm onSignedIn={handleSignedIn} notice={notice} />;
  }

  const timeZone = appointments?.timeZone ?? "Asia/Kolkata";

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-small text-muted-foreground">
          {t("myBookings.signedInAs", { mobile: "••••• •••••" })}
        </p>
        <Button variant="ghost" size="sm" onClick={signOut}>
          {t("myBookings.signOut")}
        </Button>
      </div>

      {notice !== null ? (
        <Alert variant="notice">
          <AlertTitle>{notice}</AlertTitle>
        </Alert>
      ) : null}

      {banner !== null ? (
        <Alert variant="notice">
          <AlertTitle>{banner}</AlertTitle>
        </Alert>
      ) : null}

      {appointmentsState === "loading" ? (
        <div aria-busy="true" className="flex flex-col gap-3">
          <p role="status" className="text-small text-muted-foreground">
            {t("myBookings.listLoading")}
          </p>
          <Skeleton className="h-32 rounded-lg" />
          <Skeleton className="h-32 rounded-lg" />
        </div>
      ) : appointmentsState === "error" ? (
        <ErrorState
          title={t("myBookings.errorTitle")}
          description={t("myBookings.errorDescription")}
          action={
            <Button variant="outline" size="sm" onClick={() => setRefreshKey((key) => key + 1)}>
              {t("myBookings.retry")}
            </Button>
          }
        />
      ) : appointments !== null ? (
        <>
          <section aria-labelledby="upcoming-heading" className="flex flex-col gap-3">
            <h2 id="upcoming-heading" className="font-heading text-h2 text-foreground">
              {t("myBookings.upcomingHeading")}
            </h2>
            {appointments.upcoming.length === 0 ? (
              <EmptyState
                title={t("myBookings.emptyUpcoming")}
                action={
                  <Button asChild size="sm" variant="outline">
                    <Link href="/book">{t("myBookings.bookSlot")}</Link>
                  </Button>
                }
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {appointments.upcoming.map((appointment) => (
                  <AppointmentCard
                    key={appointment.id}
                    appointment={appointment}
                    timeZone={timeZone}
                    upcoming
                    onReschedule={() => setRescheduleTarget(appointment)}
                    onCancel={() => setCancelTarget(appointment)}
                  />
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="history-heading" className="flex flex-col gap-3">
            <h2 id="history-heading" className="font-heading text-h2 text-foreground">
              {t("myBookings.historyHeading")}
            </h2>
            {appointments.history.length === 0 ? (
              <p className="text-small text-muted-foreground">{t("myBookings.emptyHistory")}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {appointments.history.map((appointment) => (
                  <AppointmentCard
                    key={appointment.id}
                    appointment={appointment}
                    timeZone={timeZone}
                    upcoming={false}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}

      <PreferencesForm token={session.token} onSessionInvalid={handleSessionInvalid} />

      {rescheduleTarget !== null ? (
        <RescheduleDialog
          key={`reschedule-${rescheduleTarget.id}`}
          appointment={rescheduleTarget}
          token={session.token}
          timeZone={timeZone}
          services={services}
          open
          onOpenChange={(open) => {
            if (!open) {
              setRescheduleTarget(null);
            }
          }}
          onDone={handleChanged}
          onSessionInvalid={handleSessionInvalid}
        />
      ) : null}

      {cancelTarget !== null ? (
        <CancelDialog
          key={`cancel-${cancelTarget.id}`}
          appointment={cancelTarget}
          token={session.token}
          timeZone={timeZone}
          open
          onOpenChange={(open) => {
            if (!open) {
              setCancelTarget(null);
            }
          }}
          onDone={handleChanged}
          onSessionInvalid={handleSessionInvalid}
        />
      ) : null}
    </div>
  );
}
