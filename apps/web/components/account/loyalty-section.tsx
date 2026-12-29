"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { apiGet, apiPost, bearer, isUnauthorized, type ApiFailure } from "@/lib/api-client";
import { formatDateInZone } from "@/lib/datetime";
import { useLanguage, useT } from "@/lib/messages/customer";
import { t as english } from "@/lib/messages";
import type { LoyaltyEntry } from "@/lib/domain/loyalty";
import type { MyLoyalty } from "@/lib/server/loyalty";

export interface LoyaltySectionProps {
  token: string;
  onSessionInvalid: () => void;
}

function referralError(failure: ApiFailure, t: typeof english = english): string {
  switch (failure.code) {
    case "SELF_REFERRAL":
      return t("myBookings.loyalty.referral.errorSelf");
    case "VALIDATION_ERROR":
      return t("myBookings.loyalty.referral.errorInvalid");
    case "RATE_LIMITED":
      return t("myBookings.loyalty.referral.errorRateLimited");
    default:
      return t("myBookings.loyalty.referral.errorGeneric");
  }
}

function entryLabel(entry: LoyaltyEntry, t: typeof english = english): string {
  switch (entry.kind) {
    case "earn":
      return t("myBookings.loyalty.entryEarn");
    case "redeem":
      return t("myBookings.loyalty.entryRedeem");
    case "expire":
      return t("myBookings.loyalty.entryExpire");
    default:
      return t("myBookings.loyalty.entryAdjust");
  }
}

/**
 * Loyalty and referral panel on My bookings (docs/UX-JOURNEYS.md §5.1): the
 * server-computed stamp card, its recent ledger and the friend referral form.
 * The counts are never computed from local storage - they come from
 * /api/v1/me/loyalty on every load.
 */
export function LoyaltySection({ token, onSessionInvalid }: LoyaltySectionProps) {
  const language = useLanguage();
  const t = useT();
  const [card, setCard] = useState<MyLoyalty | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [refreshKey, setRefreshKey] = useState(0);
  const [friendMobile, setFriendMobile] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    // Keep the current card visible while refreshing (after a referral, the
    // stamp list updates in place); the initial state is already "loading".
    void apiGet<MyLoyalty>("/api/v1/me/loyalty", {
      headers: bearer(token),
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      if (result.ok) {
        setCard(result.data);
        setState("ok");
      } else if (isUnauthorized(result)) {
        onSessionInvalid();
      } else {
        setState("error");
      }
    });

    return () => controller.abort();
  }, [token, refreshKey, onSessionInvalid]);

  async function submitReferral() {
    const digits = friendMobile.replace(/\D/g, "").slice(0, 10);

    setNotice(null);
    setFormError(null);

    if (!/^\d{10}$/.test(digits)) {
      setFormError(t("myBookings.loyalty.referral.errorInvalid"));
      return;
    }

    setSubmitting(true);

    const result = await apiPost<{ submitted: true }>(
      "/api/v1/me/referrals",
      { friendMobile: digits },
      { headers: bearer(token) },
    );

    setSubmitting(false);

    if (result.ok) {
      setFriendMobile("");
      setNotice(t("myBookings.loyalty.referral.submitted"));
      setRefreshKey((key) => key + 1);
      return;
    }

    if (isUnauthorized(result)) {
      onSessionInvalid();
      return;
    }

    setFormError(referralError(result, t));
  }

  return (
    <section aria-labelledby="loyalty-heading" className="flex flex-col gap-3">
      <h2 id="loyalty-heading" className="font-heading text-h2 text-foreground">
        {t("myBookings.loyalty.heading")}
      </h2>

      {state === "loading" ? (
        <p role="status" className="text-small text-muted-foreground">
          {t("myBookings.loyalty.loading")}
        </p>
      ) : state === "error" ? (
        <ErrorState
          title={t("myBookings.loyalty.errorTitle")}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setState("loading");
                setRefreshKey((key) => key + 1);
              }}
            >
              {t("myBookings.loyalty.retry")}
            </Button>
          }
        />
      ) : card !== null ? (
        <div className="flex flex-col gap-4 rounded-lg border border-border px-4 py-3">
          <div className="flex flex-col gap-1">
            <p className="text-label font-medium text-foreground">
              {t("myBookings.loyalty.stamps", {
                stamps: card.stamps,
                required: card.stampsRequired,
              })}
            </p>
            <p className="text-small text-muted-foreground">
              {t("myBookings.loyalty.balance", { points: card.balance })} ·{" "}
              {t("myBookings.loyalty.rewardHint")}
            </p>
          </div>

          {card.lifetimeVisits === 0 ? (
            <p className="text-small text-muted-foreground">{t("myBookings.loyalty.empty")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              <h3 className="text-label font-medium text-foreground">
                {t("myBookings.loyalty.historyHeading")}
              </h3>
              <ul className="flex flex-col gap-1 text-small">
                {card.recent.map((entry) => (
                  <li key={entry.id} className="flex justify-between gap-4">
                    <span className="text-muted-foreground">{entryLabel(entry, t)}</span>
                    <span className="tabular-nums">
                      {entry.points > 0 ? `+${entry.points}` : entry.points} ·{" "}
                      {formatDateInZone(entry.createdAt, card.timeZone, language)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <h3 className="text-label font-medium text-foreground">
              {t("myBookings.loyalty.referral.heading")}
            </h3>
            <p className="text-small text-muted-foreground">
              {t("myBookings.loyalty.referral.intro")}
            </p>
            <p className="text-small text-foreground">
              {t("myBookings.loyalty.referral.summary", {
                invited: card.referral.invited,
                rewarded: card.referral.rewarded,
              })}
            </p>
            {card.referral.joinedByReferral ? (
              <p className="text-small text-muted-foreground">
                {t("myBookings.loyalty.referral.joined")}
              </p>
            ) : null}
            <label htmlFor="referral-mobile" className="text-label font-medium text-foreground">
              {t("myBookings.loyalty.referral.label")}
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="referral-mobile"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={10}
                value={friendMobile}
                aria-describedby="referral-status"
                aria-invalid={formError !== null}
                placeholder={t("myBookings.loyalty.referral.placeholder")}
                onChange={(event) => {
                  setFriendMobile(event.target.value.replace(/\D/g, "").slice(0, 10));
                  setFormError(null);
                  setNotice(null);
                }}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={submitReferral}
                disabled={submitting || friendMobile.length === 0}
              >
                {submitting ? <Spinner label="" /> : null}
                {submitting
                  ? t("myBookings.loyalty.referral.submitting")
                  : t("myBookings.loyalty.referral.submit")}
              </Button>
            </div>
            <div id="referral-status" aria-live="polite">
              {notice !== null ? (
                <p className="text-small text-foreground">{notice}</p>
              ) : formError !== null ? (
                <p className="text-small text-destructive">{formError}</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <EmptyState title={t("myBookings.loyalty.empty")} />
      )}
    </section>
  );
}
