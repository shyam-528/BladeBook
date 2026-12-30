"use client";

import { useEffect, useState } from "react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { apiGet, apiPatch, bearer, isUnauthorized } from "@/lib/api-client";
import { useT } from "@/lib/messages/customer";
import type { MyPreferences } from "@/lib/server/me";

export interface PreferencesFormProps {
  token: string;
  onSessionInvalid: () => void;
}

export function PreferencesForm(props: PreferencesFormProps) {
  return <PreferencesEditor key={props.token} {...props} />;
}

function PreferencesEditor({ token, onSessionInvalid }: PreferencesFormProps) {
  const t = useT();
  const [preferences, setPreferences] = useState<MyPreferences | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [refreshKey, setRefreshKey] = useState(0);
  const [fullName, setFullName] = useState("");
  const [bookingMessages, setBookingMessages] = useState(false);
  const [marketingMessages, setMarketingMessages] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    void apiGet<MyPreferences>("/api/v1/me/preferences", {
      headers: bearer(token),
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      if (result.ok) {
        setPreferences(result.data);
        setFullName(result.data.customer.fullName);
        setBookingMessages(result.data.consents.bookingMessages.granted);
        setMarketingMessages(result.data.consents.marketingMessages.granted);
        setState("ok");
      } else if (isUnauthorized(result)) {
        onSessionInvalid();
      } else {
        setState("error");
      }
    });

    return () => controller.abort();
  }, [token, refreshKey, onSessionInvalid]);

  async function save() {
    setSaving(true);
    setSavedMessage(null);
    setSaveError(null);

    const name = fullName.trim();
    const result = await apiPatch<MyPreferences>(
      "/api/v1/me/preferences",
      {
        ...(name.length > 0 && name !== preferences?.customer.fullName ? { fullName: name } : {}),
        consents: { bookingMessages, marketingMessages },
      },
      { headers: bearer(token) },
    );

    setSaving(false);

    if (result.ok) {
      setPreferences(result.data);
      setFullName(result.data.customer.fullName);
      setSavedMessage(t("myBookings.preferences.saved"));
      return;
    }

    if (isUnauthorized(result)) {
      onSessionInvalid();
      return;
    }

    setSaveError(t("myBookings.preferences.errorSave"));
  }

  return (
    <section aria-labelledby="preferences-heading" className="flex flex-col gap-3">
      <h2 id="preferences-heading" className="font-heading text-h2 text-foreground">
        {t("myBookings.preferences.heading")}
      </h2>

      {state === "loading" ? (
        <p role="status" className="text-small text-muted-foreground">
          {t("myBookings.preferences.loading")}
        </p>
      ) : state === "error" ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-small text-destructive">{t("myBookings.preferences.errorTitle")}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setState("loading");
              setRefreshKey((key) => key + 1);
            }}
          >
            {t("myBookings.preferences.retry")}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-col gap-2">
            <label htmlFor="preferences-name" className="text-label font-medium text-foreground">
              {t("myBookings.preferences.nameLabel")}
            </label>
            <Input
              id="preferences-name"
              type="text"
              autoComplete="name"
              maxLength={120}
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
            />
          </div>

          <CheckboxField
            id="preferences-booking"
            label={t("myBookings.preferences.bookingUpdates")}
            checked={bookingMessages}
            onChange={(event) => setBookingMessages(event.target.checked)}
          />
          <CheckboxField
            id="preferences-marketing"
            label={t("myBookings.preferences.marketing")}
            checked={marketingMessages}
            onChange={(event) => setMarketingMessages(event.target.checked)}
          />

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="outline" size="sm" disabled={saving} aria-busy={saving}>
              {saving ? <Spinner label="" /> : null}
              {saving ? t("myBookings.preferences.saving") : t("myBookings.preferences.save")}
            </Button>
            <p role="status" className="text-small text-muted-foreground">
              {savedMessage ?? ""}
            </p>
          </div>

          {saveError !== null ? (
            <Alert variant="destructive">
              <AlertTitle>{saveError}</AlertTitle>
            </Alert>
          ) : null}
        </form>
      )}
    </section>
  );
}
