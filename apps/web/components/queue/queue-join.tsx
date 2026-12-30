"use client";
import type { MessageKey } from "@/lib/messages";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { apiGet, apiPost, bearer, isUnauthorized } from "@/lib/api-client";
import { formatTimeInZone } from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT } from "@/lib/messages/customer";
import type { CatalogueService, StaffMember } from "@/lib/server/catalogue";
import type { JoinQueueResponse, QueueEntryStatus, QueuePublicStatus } from "@/lib/server/queue";

/**
 * The queue place is kept in sessionStorage: the access token is needed to
 * read the position, and losing it on a reload would strand the customer in a
 * queue they cannot see. It dies with the tab, like the My bookings session.
 */
const QUEUE_KEY = "bladebook.queueEntry";

interface StoredQueueEntry {
  id: string;
  accessToken: string;
  ticket: string;
  serviceName: string;
  joinedAt: string;
}

// Only show a tab-specific ticket after the shared server HTML has hydrated.
const subscribeToHydration = () => () => {};

function readStoredEntry(): StoredQueueEntry | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(QUEUE_KEY);

    if (raw === null) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);

    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }

    const record = parsed as Record<string, unknown>;

    if (
      typeof record.id === "string" &&
      typeof record.accessToken === "string" &&
      typeof record.ticket === "string" &&
      typeof record.serviceName === "string" &&
      typeof record.joinedAt === "string"
    ) {
      return {
        id: record.id,
        accessToken: record.accessToken,
        ticket: record.ticket,
        serviceName: record.serviceName,
        joinedAt: record.joinedAt,
      };
    }
  } catch {
    // Corrupt storage is the same as no place in line.
  }

  return null;
}

function storeEntry(entry: StoredQueueEntry | null): void {
  try {
    if (entry === null) {
      window.sessionStorage.removeItem(QUEUE_KEY);
    } else {
      window.sessionStorage.setItem(QUEUE_KEY, JSON.stringify(entry));
    }
  } catch {
    // Storage can be disabled; the in-memory place still works.
  }
}

function digitsOnly(value: string, maxLength: number): string {
  return value.replace(/\D/g, "").slice(0, maxLength);
}

/**
 * Walk-in queue (docs/UX-JOURNEYS.md §5.2): join with a mobile number, then see
 * the server's position and estimate. The estimate is refreshed by polling
 * every 30 s or on demand - it is never computed in the browser.
 */
export function QueueJoin() {
  const language = useLanguage();
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  const [services, setServices] = useState<CatalogueService[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [timeZone, setTimeZone] = useState("Asia/Kolkata");
  const [catalogueError, setCatalogueError] = useState(false);
  const [serviceSlug, setServiceSlug] = useState("");
  const [staffId, setStaffId] = useState("");
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  // Booking-message consent (SPEC §2 rule 4): unticked by default and sent
  // explicitly on every join, so no consent is ever granted implicitly.
  const [consentBookingMessages, setConsentBookingMessages] = useState(false);
  const [status, setStatus] = useState<QueuePublicStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<MessageKey | null>(null);
  const [mobileError, setMobileError] = useState<MessageKey | null>(null);
  const [serviceError, setServiceError] = useState<MessageKey | null>(null);
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const [storedEntry, setQueueEntry] = useState(readStoredEntry);
  const queueEntry = hydrated ? storedEntry : null;
  const [entryStatus, setEntryStatus] = useState<QueueEntryStatus | null>(null);
  const [entryLost, setEntryLost] = useState(false);
  const [pollError, setPollError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([
      apiGet<{ services: CatalogueService[]; timeZone: string }>("/api/v1/services"),
      apiGet<{ staff: StaffMember[] }>("/api/v1/staff"),
    ]).then(([servicesResult, staffResult]) => {
      if (servicesResult.ok) {
        setServices(servicesResult.data.services);
        setTimeZone(servicesResult.data.timeZone);
      } else {
        setCatalogueError(true);
      }

      if (staffResult.ok) {
        setStaff(staffResult.data.staff);
      }
    });
  }, []);

  // Public shop status, plus the estimate for the chosen service.
  useEffect(() => {
    const controller = new AbortController();
    const query = serviceSlug === "" ? "" : `?service=${encodeURIComponent(serviceSlug)}`;

    void apiGet<QueuePublicStatus>(`/api/v1/queue${query}`, {
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      if (result.ok) {
        setStatusError(false);
        setStatus(result.data);
      } else {
        setStatus(null);
        setStatusError(true);
      }
    });

    return () => controller.abort();
  }, [serviceSlug]);

  const refreshEntry = useCallback(
    async (signal?: AbortSignal) => {
      if (queueEntry === null) {
        return;
      }

      const result = await apiGet<QueuePublicStatus>(
        `/api/v1/queue?entry=${encodeURIComponent(queueEntry.id)}`,
        { headers: bearer(queueEntry.accessToken), signal },
      );
      if (signal?.aborted) return;

      if (result.ok) {
        setEntryStatus(result.data.entry);
        setLastUpdated(new Date().toISOString());
        setPollError(false);
        return;
      }

      if (isUnauthorized(result) || result.code === "QUEUE_NOT_FOUND") {
        storeEntry(null);
        setQueueEntry(null);
        setEntryStatus(null);
        setEntryLost(true);
        return;
      }

      setPollError(true);
    },
    [queueEntry],
  );

  // Poll every 30 s while a place in line is shown; the estimate is only ever
  // the server's.
  useEffect(() => {
    if (queueEntry === null) {
      return;
    }

    const controller = new AbortController();
    const poll = () => void refreshEntry(controller.signal);
    poll();
    const id = window.setInterval(poll, 30_000);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [queueEntry, refreshEntry]);

  const selectedService = services.find((service) => service.slug === serviceSlug) ?? null;
  const qualifiedStaff =
    selectedService === null
      ? staff
      : staff.filter((member) => member.serviceIds.includes(selectedService.id));

  async function join() {
    let valid = true;

    if (serviceSlug === "") {
      setServiceError("queue.form.errorService");
      valid = false;
    }

    if (!/^\d{10}$/.test(mobile)) {
      setMobileError("queue.form.errorMobile");
      valid = false;
    }

    if (!valid) {
      return;
    }

    setJoining(true);
    setJoinError(null);
    const result = await apiPost<JoinQueueResponse>("/api/v1/queue", {
      service: serviceSlug,
      ...(staffId === "" ? {} : { staffId }),
      mobile,
      ...(name.trim() === "" ? {} : { name: name.trim() }),
      consentBookingMessages,
    });
    setJoining(false);

    if (result.ok) {
      const stored: StoredQueueEntry = {
        id: result.data.id,
        accessToken: result.data.accessToken,
        ticket: result.data.ticket,
        serviceName: result.data.serviceName,
        joinedAt: result.data.joinedAt,
      };

      storeEntry(stored);
      setQueueEntry(stored);
      setEntryStatus({
        entryId: result.data.id,
        ticket: result.data.ticket,
        status: result.data.status,
        position: result.data.position,
        estimatedWaitMinutes: result.data.estimatedWaitMinutes,
        youAreNext: result.data.youAreNext,
        joinedAt: result.data.joinedAt,
        serviceName: result.data.serviceName,
        staffId: result.data.staffId,
      });
      setLastUpdated(result.data.joinedAt);
      setMobile("");
      setName("");
      setConsentBookingMessages(false);
      return;
    }

    switch (result.code) {
      case "QUEUE_CLOSED":
        setJoinError("queue.form.errorClosed");
        break;
      case "QUEUE_ALREADY_JOINED":
        setJoinError("queue.form.errorAlreadyJoined");
        break;
      case "VALIDATION_ERROR":
        setJoinError("queue.form.errorMobile");
        break;
      case "QUEUE_UNAVAILABLE":
        setJoinError("queue.status.error");
        break;
      default:
        setJoinError("queue.form.errorGeneric");
    }
  }

  if (entryLost) {
    return (
      <section aria-labelledby="queue-lost-heading" className="flex flex-col gap-3">
        <h2 id="queue-lost-heading" className="font-heading text-h2 text-foreground">
          {t("queue.joined.heading")}
        </h2>
        <Alert variant="notice">
          <AlertTitle>{t("queue.joined.notFound")}</AlertTitle>
        </Alert>
        <div>
          <Button variant="outline" onClick={() => setEntryLost(false)}>
            {t("queue.joined.joinAgain")}
          </Button>
        </div>
      </section>
    );
  }

  if (queueEntry !== null) {
    const position = entryStatus?.position ?? null;

    return (
      <section aria-labelledby="in-line-heading" className="flex flex-col gap-4">
        <h2 id="in-line-heading" className="font-heading text-h2 text-foreground">
          {t("queue.joined.heading")}
        </h2>

        <div className="flex flex-col gap-2 rounded-lg border border-ink bg-secondary px-5 py-5 text-secondary-foreground">
          <p className="text-h2 font-medium">
            {position === null
              ? t("queue.joined.positionUnknown")
              : t("queue.joined.position", { position })}
          </p>
          <p className="text-small">{t("queue.joined.ticket", { ticket: queueEntry.ticket })}</p>
          <p className="text-small">
            {entryStatus === null || entryStatus.estimatedWaitMinutes === null
              ? t("queue.joined.estimateUnknown")
              : t("queue.joined.estimate", {
                  minutes: entryStatus.estimatedWaitMinutes,
                })}
          </p>
          {entryStatus?.youAreNext ? (
            <p className="text-small font-medium">{t("queue.joined.youAreNext")}</p>
          ) : null}
          <p className="text-caption opacity-80">
            {t("queue.joined.service", { service: catalogueLabel(queueEntry.serviceName) })}
          </p>
        </div>

        {pollError ? (
          <Alert variant="destructive">
            <AlertTitle>{t("queue.joined.error")}</AlertTitle>
          </Alert>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              setRefreshing(true);
              try {
                await refreshEntry();
              } finally {
                setRefreshing(false);
              }
            }}
            disabled={refreshing}
          >
            {refreshing ? <Spinner label="" /> : null}
            {refreshing ? t("queue.joined.refreshing") : t("queue.joined.refresh")}
          </Button>
          {lastUpdated !== null ? (
            <p role="status" className="text-small text-muted-foreground">
              {t("queue.joined.updated", {
                time: formatTimeInZone(lastUpdated, timeZone, language),
              })}
            </p>
          ) : null}
        </div>

        <p className="text-caption text-muted-foreground">{t("queue.joined.pollNote")}</p>
        <p className="text-small text-muted-foreground">{t("queue.joined.disclaimer")}</p>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="queue-status-heading" className="flex flex-col gap-2">
        <h2 id="queue-status-heading" className="font-heading text-h2 text-foreground">
          {t("queue.status.heading")}
        </h2>
        {statusError ? (
          <Alert variant="destructive">
            <AlertTitle>{t("queue.status.error")}</AlertTitle>
          </Alert>
        ) : status === null ? (
          <p role="status" className="text-small text-muted-foreground">
            {t("queue.status.loading")}
          </p>
        ) : (
          <div className="flex flex-col gap-1 text-small">
            <p className="flex items-center gap-2 font-medium text-foreground">
              <span
                aria-hidden="true"
                className={
                  status.open
                    ? "size-2.5 rounded-full bg-brass"
                    : "size-2.5 rounded-full bg-muted-foreground"
                }
              />
              {status.open ? t("queue.status.open") : t("queue.status.closed")}
            </p>
            <p className="text-muted-foreground">
              {status.estimatedWaitMinutes === null
                ? t("queue.status.estimateUnknown")
                : t("queue.status.estimate", { minutes: status.estimatedWaitMinutes })}
            </p>
            <p className="text-muted-foreground">
              {t("queue.status.waiting", { count: status.waitingCount })}
            </p>
            <p className="text-caption text-muted-foreground">{t("queue.status.hours")}</p>
          </div>
        )}
      </section>

      <section aria-labelledby="join-heading" className="flex flex-col gap-3">
        <h2 id="join-heading" className="font-heading text-h2 text-foreground">
          {t("queue.form.heading")}
        </h2>

        {catalogueError ? (
          <Alert variant="destructive">
            <AlertTitle>{t("queue.form.errorGeneric")}</AlertTitle>
          </Alert>
        ) : null}

        {joinError !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{t(joinError)}</AlertTitle>
          </Alert>
        ) : null}

        <div className="flex flex-col gap-2">
          <label htmlFor="queue-service" className="text-label font-medium text-foreground">
            {t("queue.form.serviceLabel")}
          </label>
          <select
            id="queue-service"
            value={serviceSlug}
            aria-invalid={serviceError !== null}
            aria-describedby={serviceError === null ? undefined : "queue-service-error"}
            onChange={(event) => {
              setStatusError(false);
              setStatus(null);
              setServiceSlug(event.target.value);
              setStaffId("");
              setServiceError(null);
            }}
            className="min-h-touch w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <option value="">{t("queue.form.servicePlaceholder")}</option>
            {services.map((service) => (
              <option key={service.id} value={service.slug}>
                {catalogueLabel(service.name)}
              </option>
            ))}
          </select>
          {serviceError !== null ? (
            <p id="queue-service-error" className="text-small text-destructive">
              {t(serviceError)}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="queue-barber" className="text-label font-medium text-foreground">
            {t("queue.form.barberLabel")}
          </label>
          <select
            id="queue-barber"
            value={staffId}
            onChange={(event) => setStaffId(event.target.value)}
            className="min-h-touch w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <option value="">{t("queue.form.anyBarber")}</option>
            {qualifiedStaff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.displayName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="queue-mobile" className="text-label font-medium text-foreground">
            {t("queue.form.mobileLabel")}
          </label>
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="text-body text-muted-foreground">
              +91
            </span>
            <Input
              id="queue-mobile"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={10}
              value={mobile}
              aria-invalid={mobileError !== null}
              aria-describedby={mobileError === null ? undefined : "queue-mobile-error"}
              placeholder={t("queue.form.mobilePlaceholder")}
              onChange={(event) => {
                setMobile(digitsOnly(event.target.value, 10));
                setMobileError(null);
              }}
            />
          </div>
          {mobileError !== null ? (
            <p id="queue-mobile-error" className="text-small text-destructive">
              {t(mobileError)}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="queue-name" className="text-label font-medium text-foreground">
            {t("queue.form.nameLabel")}
          </label>
          <Input
            id="queue-name"
            type="text"
            autoComplete="name"
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <CheckboxField
          id="queue-consent-booking-messages"
          label={t("queue.form.consentBookingLabel")}
          hint={t("queue.form.consentBookingHint")}
          checked={consentBookingMessages}
          onChange={(event) => setConsentBookingMessages(event.target.checked)}
        />

        <Button onClick={join} disabled={joining} aria-busy={joining}>
          {joining ? <Spinner label="" /> : null}
          {joining ? t("queue.form.submitting") : t("queue.form.submit")}
        </Button>
        <p className="text-small text-muted-foreground">{t("queue.form.note")}</p>
      </section>
    </div>
  );
}
