"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/api-client";
import { LOGIN_PATTERN, type CustomerAccount } from "@/lib/customer-account";
import { useT } from "@/lib/messages/customer";
import type { MessageKey } from "@/lib/messages";

export function useCustomerAccount() {
  const [account, setAccount] = useState<CustomerAccount | null>();
  const [failed, setFailed] = useState(false);
  const version = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      const id = ++version.current;
      const result = await apiGet<CustomerAccount | null>("/api/v1/account", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!controller.signal.aborted && id === version.current) {
        setFailed(!result.ok);
        setAccount(result.ok ? result.data : null);
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  return {
    account,
    failed,
    onChange: (value: CustomerAccount | null) => {
      version.current++;
      setFailed(false);
      setAccount(value);
    },
  };
}

export function CustomerAccess({
  account,
  failed,
  onChange,
}: ReturnType<typeof useCustomerAccount>) {
  const t = useT();
  const [mode, setMode] = useState<"login" | "register" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError(null);
    const result = await apiPost<CustomerAccount | null>(
      "/api/v1/account",
      { ...body, action: account ? "logout" : mode },
      { headers: { "x-honeyglow-account": "1" } },
    );
    setBusy(false);
    if (result.ok) {
      form.reset();
      setMode(null);
      onChange(result.data);
    } else {
      setError(
        result.status === 409
          ? "account.taken"
          : result.status === 401
            ? "account.invalid"
            : result.status === 429
              ? "account.limited"
              : result.status === 400
                ? "account.check"
                : "account.unavailable",
      );
    }
  }
  const register = mode === "register";
  return (
    <section
      aria-label={t("account.title")}
      className="rounded-xl border border-border bg-card p-4 text-small text-card-foreground"
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        {account ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 break-words">
              <strong>{account.fullName}</strong>
              <p className="text-muted-foreground">
                {t("account.id")} · {account.username}
              </p>
            </div>
            <Button type="submit" disabled={busy} size="sm" variant="outline">
              {t("account.logout")}
            </Button>
          </div>
        ) : account === undefined ? (
          <p role="status">{t("myBookings.loading")}</p>
        ) : (
          <>
            <p className="font-medium">{t("account.hint")}</p>
            <div className="flex flex-wrap gap-2">
              {(["login", "register"] as const).map((action) => (
                <Button
                  key={action}
                  type="button"
                  size="sm"
                  aria-pressed={action === mode}
                  variant={mode === action ? "primary" : "outline"}
                  disabled={busy}
                  onClick={() => {
                    setMode(action === mode ? null : action);
                    setError(null);
                  }}
                >
                  {t(action === "login" ? "account.login" : "account.register")}
                </Button>
              ))}
            </div>
            {mode && (
              <fieldset key={mode} disabled={busy} className="flex min-w-0 flex-col gap-3">
                {register && (
                  <>
                    <label className="grid gap-1">
                      {t("account.name")}
                      <Input name="fullName" autoComplete="name" required maxLength={100} />
                    </label>
                    <label className="grid gap-1">
                      {t("account.phone")}
                      <Input
                        name="mobile"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        pattern="[6-9][0-9]{9}"
                        maxLength={10}
                        required
                      />
                    </label>
                  </>
                )}
                <label className="grid gap-1">
                  {t("account.id")}
                  <Input
                    name="username"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    minLength={4}
                    maxLength={24}
                    pattern={LOGIN_PATTERN}
                    aria-describedby={register ? "login-format" : undefined}
                    required
                  />
                </label>
                {register && (
                  <p id="login-format" className="text-caption text-muted-foreground">
                    {t("account.format")}
                  </p>
                )}
                <label className="grid gap-1">
                  {t("account.password")}
                  <Input
                    name="password"
                    type="password"
                    autoComplete={register ? "new-password" : "current-password"}
                    required
                    minLength={10}
                    maxLength={72}
                  />
                </label>
                {register && (
                  <p className="text-caption text-muted-foreground">{t("account.secretHint")}</p>
                )}
                <Button type="submit">{t(register ? "account.create" : "account.continue")}</Button>
              </fieldset>
            )}
          </>
        )}
        {error || failed ? (
          <p role="alert" className="text-destructive">
            {t(error ?? "account.unavailable")}
          </p>
        ) : null}
      </form>
    </section>
  );
}
