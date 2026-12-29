"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { CustomerPage } from "@/components/site/customer-page";
import { useT } from "@/lib/messages/customer";

type ErrorProps = {
  error: unknown;
  retry: () => void;
};

export default function Error(props: ErrorProps) {
  return (
    <CustomerPage>
      <ErrorContent {...props} />
    </CustomerPage>
  );
}

function ErrorContent({ error, retry }: ErrorProps) {
  const t = useT();
  useEffect(() => {
    // Replace with the error reporting service when one is set up.
    console.error(error);
  }, [error]);

  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? (error as { digest?: unknown }).digest
      : undefined;
  const reference = typeof digest === "string" ? digest : undefined;

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <ErrorState
        title={t("states.error.title")}
        description={t("states.error.description")}
        reference={reference}
        action={<Button onClick={() => retry()}>{t("states.error.retry")}</Button>}
      />
    </main>
  );
}
