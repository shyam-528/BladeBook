import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { t } from "@/lib/messages";
import { DialogDemo } from "./dialog-demo";

export const metadata: Metadata = {
  title: t("dev.galleryTitle"),
  robots: { index: false, follow: false },
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-border pt-8">
      <h2 className="font-heading text-h2 text-foreground">{title}</h2>
      {children}
    </section>
  );
}

/**
 * Development-only component gallery. Blocked in production via the
 * NODE_ENV check below.
 */
export default function ComponentGalleryPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16"
    >
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground">{t("dev.galleryTitle")}</h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("dev.galleryDescription")}</p>
      </header>

      <Section title={t("dev.buttons")}>
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm">Small</Button>
          <Button size="default">Default</Button>
          <Button size="lg">Large</Button>
          <Button size="icon" aria-label="Icon button">
            +
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled>Disabled</Button>
          <Button asChild variant="outline">
            <Link href="/">Button as link</Link>
          </Button>
        </div>
      </Section>

      <Section title={t("dev.inputs")}>
        <div className="flex max-w-sm flex-col gap-2">
          <Label htmlFor="gallery-phone">{t("dev.inputLabel")}</Label>
          <Input
            id="gallery-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            aria-describedby="gallery-phone-hint"
          />
          <p id="gallery-phone-hint" className="text-caption text-muted-foreground">
            {t("dev.inputHint")}
          </p>
        </div>
        <div className="flex max-w-sm flex-col gap-2">
          <Label htmlFor="gallery-phone-error">{t("dev.inputLabel")}</Label>
          <Input
            id="gallery-phone-error"
            type="tel"
            inputMode="tel"
            aria-invalid="true"
            aria-describedby="gallery-phone-error-message"
          />
          <p id="gallery-phone-error-message" className="text-caption text-destructive">
            {t("dev.inputError")}
          </p>
        </div>
        <div className="flex max-w-sm flex-col gap-2">
          <Label htmlFor="gallery-phone-disabled">{t("dev.inputLabel")}</Label>
          <Input id="gallery-phone-disabled" disabled />
        </div>
      </Section>

      <Section title={t("dev.badges")}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge>Default</Badge>
          <Badge variant="brass">Brass</Badge>
          <Badge variant="ink">Ink</Badge>
          <Badge variant="oxblood">Oxblood</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="muted">Muted</Badge>
        </div>
      </Section>

      <Section title={t("dev.alerts")}>
        <Alert>
          <AlertTitle>{t("dev.alertTitle")}</AlertTitle>
          <AlertDescription>{t("dev.alertBody")}</AlertDescription>
        </Alert>
        <Alert variant="notice">
          <AlertTitle>{t("dev.alertTitle")}</AlertTitle>
          <AlertDescription>{t("dev.alertBody")}</AlertDescription>
        </Alert>
        <Alert variant="destructive">
          <AlertTitle>{t("dev.alertErrorTitle")}</AlertTitle>
          <AlertDescription>{t("dev.alertErrorBody")}</AlertDescription>
        </Alert>
      </Section>

      <Section title={t("dev.cards")}>
        <Card>
          <CardHeader>
            <CardTitle>{t("dev.cardTitle")}</CardTitle>
            <CardDescription>{t("dev.cardDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-small text-muted-foreground">{t("dev.cardBody")}</p>
          </CardContent>
        </Card>
      </Section>

      <Section title={t("dev.dialog")}>
        <DialogDemo />
      </Section>

      <Section title={t("dev.feedback")}>
        <div className="flex flex-col gap-2" aria-busy="true">
          <span className="text-caption text-muted-foreground">Skeleton</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
        <div className="flex items-center gap-3">
          <Spinner />
          <span className="text-small text-muted-foreground">Spinner</span>
        </div>
        <EmptyState
          title={t("dev.emptyTitle")}
          description={t("dev.emptyDescription")}
          action={
            <Button asChild variant="outline">
              <Link href="/">{t("states.notFound.action")}</Link>
            </Button>
          }
        />
        <ErrorState
          title={t("states.error.title")}
          description={t("states.error.description")}
          reference="DEV-0000"
          action={
            <Button asChild variant="outline">
              <Link href="/">{t("states.notFound.action")}</Link>
            </Button>
          }
        />
      </Section>
    </main>
  );
}
