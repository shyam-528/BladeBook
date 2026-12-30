"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { CustomerAccess, useCustomerAccount } from "./customer-access";
import { accountHeaders } from "@/lib/customer-account";
import type { MyAppointments } from "@/lib/server/me";
import { AppointmentCard } from "@/components/account/appointment-card";
import { CancelDialog } from "@/components/account/cancel-dialog";
import { RescheduleDialog } from "@/components/account/reschedule-dialog";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { apiGet, bearer } from "@/lib/api-client";
import { useT } from "@/lib/messages/customer";
import type { CatalogueService } from "@/lib/server/catalogue";
import {
  readLink,
  rememberBooking,
  savedBookings,
  saveBookings,
  type GuestAppointment,
  type Access,
} from "@/lib/guest-bookings";

type Visit = GuestAppointment & { access: Access | null };

export function MyBookings({ notice }: { notice?: string } = {}) {
  const t = useT();
  const auth = useCustomerAccount();
  // The guest link is consumed when Visits mounts after account lookup.
  const [guest, setGuest] = useState(() => typeof window !== "undefined" && !!window.location.hash);
  const username = guest ? undefined : auth.account?.username;
  return (
    <div className="flex flex-col gap-5">
      <CustomerAccess
        {...auth}
        onChange={(account) => {
          setGuest(false);
          auth.onChange(account);
        }}
      />
      {auth.account && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-h3">{t(guest ? "account.guest" : "account.mine")}</h2>
          <Button size="sm" variant="ghost" onClick={() => setGuest(!guest)}>
            {t(guest ? "account.mine" : "account.guest")}
          </Button>
        </div>
      )}
      {auth.account !== undefined && (
        <Visits
          key={username ? "account:" + username : "guest"}
          username={username}
          notice={notice}
        />
      )}
    </div>
  );
}

function Visits({ username, notice }: { username?: string; notice?: string }) {
  const t = useT();
  const [links, setLinks] = useState<Access[] | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [banner, setBanner] = useState<string | null>(null);
  const [services, setServices] = useState<CatalogueService[]>([]);
  const [rescheduleTarget, setRescheduleTarget] = useState<Visit | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Visit | null>(null);

  useEffect(() => {
    if (username) return;
    function restore() {
      const hash = window.location.hash;
      const access = readLink(hash);
      if (hash) {
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname + window.location.search,
        );
        setInvalid(!access);
      }
      setLinks((current) => {
        const saved = current ?? savedBookings();
        return access
          ? [access, ...saved.filter((item) => item.id !== access.id)].slice(0, 20)
          : saved;
      });
    }
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, [username]);

  useEffect(() => {
    if (!username && !links) return;
    const controller = new AbortController();
    const { signal } = controller;
    if (username) {
      void apiGet<MyAppointments>("/api/v1/me/appointments", {
        headers: accountHeaders(username),
        cache: "no-store",
        signal,
      }).then((result) => {
        if (signal.aborted) return;
        setNow(Date.now());
        setFailed(!result.ok);
        setVisits(
          result.ok
            ? [...result.data.upcoming, ...result.data.history].map((item) => ({
                ...item,
                access: null,
              }))
            : [],
        );
      });
      return () => controller.abort();
    }
    void Promise.all(
      (links ?? []).map(async (access) => {
        const result = await apiGet<GuestAppointment>("/api/v1/bookings/" + access.id, {
          headers: bearer(access.token),
          cache: "no-store",
          signal,
        });
        if (!result.ok || result.data.id !== access.id || signal.aborted) return null;
        return { ...result.data, access };
      }),
    ).then((results) => {
      if (signal.aborted) return;
      const loaded = results.filter((item): item is Visit & { access: Access } => item !== null);
      for (const visit of [...loaded].reverse()) rememberBooking(visit.access);
      setNow(Date.now());
      setFailed(loaded.length !== links?.length);
      setVisits(loaded.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)));
    });
    return () => controller.abort();
  }, [links, refreshKey, username]);

  useEffect(() => {
    if (!links?.length && !username) return;
    void apiGet<{ services: CatalogueService[] }>("/api/v1/services").then((result) => {
      if (result.ok) setServices(result.data.services);
    });
  }, [links, username]);

  function handleChanged(message: string) {
    setBanner(message);
    setRefreshKey((key) => key + 1);
  }

  function handleSessionInvalid() {
    setCancelTarget(null);
    setRescheduleTarget(null);
    setFailed(true);
  }

  function forget() {
    saveBookings([]);
    setLinks([]);
    setVisits([]);
    setFailed(false);
    setInvalid(false);
    setBanner(null);
  }

  const timeZone = "Asia/Kolkata";

  const upcoming = (visit: Visit) =>
    visit.status === "confirmed" && Date.parse(visit.startsAt) > now;
  const appointments = visits && {
    upcoming: visits.filter(upcoming),
    history: visits.filter((visit) => !upcoming(visit)).reverse(),
  };

  return (
    <div className="flex flex-col gap-6">
      {!username && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-small text-muted-foreground">{t("myBookings.privateHint")}</p>
          {links?.length || invalid ? (
            <Button variant="ghost" size="sm" onClick={forget}>
              {t("myBookings.forget")}
            </Button>
          ) : null}
        </div>
      )}
      {notice || banner ? (
        <Alert variant="notice">
          <AlertTitle>{banner ?? notice}</AlertTitle>
        </Alert>
      ) : null}
      {failed || invalid ? (
        <ErrorState
          title={t("myBookings.errorTitle")}
          description={t(username ? "account.reload" : "myBookings.errorDescription")}
          action={
            failed ? (
              <Button variant="outline" size="sm" onClick={() => setRefreshKey((key) => key + 1)}>
                {t("myBookings.retry")}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {!appointments ? (
        <Skeleton className="h-32 rounded-lg" aria-label={t("myBookings.listLoading")} />
      ) : !visits?.length ? (
        <EmptyState
          title={t("myBookings.emptyUpcoming")}
          action={
            <Button asChild>
              <Link href="/book">{t("myBookings.bookSlot")}</Link>
            </Button>
          }
        />
      ) : (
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
      )}

      {rescheduleTarget !== null ? (
        <RescheduleDialog
          key={`reschedule-${rescheduleTarget.id}`}
          appointment={rescheduleTarget}
          token={rescheduleTarget.access?.token ?? null}
          username={username}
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
          token={cancelTarget.access?.token ?? null}
          username={username}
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
