"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, ArrowRight } from "lucide-react";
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
    window.addEventListener("hg-account-change", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("hg-account-change", refresh);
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
      window.dispatchEvent(new Event("hg-account-change"));
    },
  };
}

export function CustomerAccess({
  pageMode,
  account,
  failed,
  onChange,
}: ReturnType<typeof useCustomerAccount> & { pageMode?: "login" | "register" }) {
  const t = useT();
  const [inlineMode, setMode] = useState<"login" | "register" | null>(null);
  const mode = pageMode ?? inlineMode;
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError(null);
    const result = await apiPost<CustomerAccount | { destination: "/admin" } | null>(
      "/api/v1/account",
      { ...body, action: account ? "logout" : mode },
      { headers: { "x-honeyglow-account": "1" } },
    );
    setBusy(false);
    if (result.ok) {
      if (result.data && "destination" in result.data && result.data.destination === "/admin") {
        window.location.replace("/admin");
        return;
      }
      if (pageMode && result.data) {
        window.location.replace("/");
        return;
      }
      form.reset();
      setMode(null);
      if (!result.data || "username" in result.data) onChange(result.data);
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
      className={
        pageMode
          ? "text-small text-card-foreground"
          : "rounded-xl border border-border bg-card p-4 text-small text-card-foreground"
      }
    >
      <form method="post" onSubmit={submit} className="flex flex-col gap-3">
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
            {!pageMode && (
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
                        setVisible(false);
                        setMode(action === mode ? null : action);
                        setError(null);
                      }}
                    >
                      {t(action === "login" ? "account.login" : "account.register")}
                    </Button>
                  ))}
                </div>
              </>
            )}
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
                  {t(register ? "account.id" : "account.identifier")}
                  <Input
                    name="username"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    minLength={register ? 4 : 1}
                    maxLength={register ? 24 : 254}
                    pattern={register ? LOGIN_PATTERN : undefined}
                    aria-describedby={register ? "login-format" : undefined}
                    required
                  />
                </label>
                {register && (
                  <p id="login-format" className="text-caption text-muted-foreground">
                    {t("account.format")}
                  </p>
                )}
                <div className="grid gap-1">
                  <label htmlFor="account-password">{t("account.password")}</label>
                  <div className="relative">
                    <Input
                      name="password"
                      id="account-password"
                      className="pr-12"
                      type={visible ? "text" : "password"}
                      autoComplete={register ? "new-password" : "current-password"}
                      required
                      minLength={register ? 10 : 1}
                      maxLength={register ? 72 : 256}
                    />
                    <button
                      type="button"
                      aria-label={t(visible ? "account.hide" : "account.show")}
                      onClick={() => setVisible(!visible)}
                      className="absolute inset-y-0 right-0 grid w-12 place-items-center text-muted-foreground hover:text-foreground"
                    >
                      {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>
                {register && (
                  <p className="text-caption text-muted-foreground">{t("account.secretHint")}</p>
                )}
                <Button
                  type="submit"
                  aria-busy={busy}
                  className={
                    pageMode
                      ? "mt-2 h-12 bg-[var(--charcoal)] text-white hover:bg-[var(--latte)]"
                      : undefined
                  }
                >
                  {t(register ? "account.create" : pageMode ? "account.login" : "account.continue")}
                  {pageMode && <ArrowRight aria-hidden="true" size={17} />}
                </Button>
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
