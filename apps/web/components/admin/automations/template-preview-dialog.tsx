"use client";

import { useActionState, useState } from "react";

import { sendTestAutomationMessageAction } from "@/app/admin/automations-actions";
import { initialAutomationActionState } from "@/app/admin/automations-action-state";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { sampleTemplateValues } from "@/lib/admin/automations";
import { renderTemplate, templateVariables } from "@/lib/automation/templates";
import { t } from "@/lib/messages";

import { AutomationFeedback } from "./automation-feedback";
import { channelLabel } from "./automation-labels";

export interface PreviewTemplateData {
  code: string;
  name: string;
  channel: string;
  language: string;
  body: string;
  variables: string[];
  isActive: boolean;
}

export interface PreviewRuleData {
  id: string;
  code: string;
  name: string;
  template: PreviewTemplateData | null;
}

/**
 * Shows a rule's message rendered with clearly fake sample values, and sends
 * the same sample through the notifier as a test to the signed-in staff
 * member's own contact.
 *
 * The owner never sees customer data here: the samples come from variable
 * names, and the server chooses the recipient from the actor's staff row.
 */
export function TemplatePreviewDialog({ rule }: { rule: PreviewRuleData }) {
  const [open, setOpen] = useState(false);
  const [sendState, sendAction, sending] = useActionState(
    sendTestAutomationMessageAction,
    initialAutomationActionState,
  );
  const template = rule.template;

  const variableNames =
    template === null
      ? []
      : [...new Set([...template.variables, ...templateVariables(template.body)])];
  const samples = sampleTemplateValues(variableNames);
  const rendered = template === null ? null : renderTemplate(template.body, samples);
  const bodyText =
    rendered !== null && rendered.status === "ok" ? rendered.text : (template?.body ?? "");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t("admin.automations.list.previewLabel", { name: rule.name })}
        >
          {t("admin.automations.list.preview")}
        </Button>
      </DialogTrigger>
      {open ? (
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("admin.automations.preview.title")}</DialogTitle>
            <DialogDescription>
              {rule.code} · {rule.name}
            </DialogDescription>
          </DialogHeader>

          {template === null ? (
            <div className="flex flex-col gap-2">
              <p className="font-medium text-foreground">
                {t("admin.automations.preview.noTemplateTitle")}
              </p>
              <p className="text-small text-muted-foreground">
                {t("admin.automations.preview.noTemplateDescription")}
              </p>
            </div>
          ) : (
            <>
              <p className="text-caption text-muted-foreground">
                {t("admin.automations.preview.templateLine", {
                  code: template.code,
                  language: template.language,
                  channel: channelLabel(template.channel),
                })}
              </p>

              <Alert variant="notice">
                <AlertTitle>{t("admin.automations.preview.notice")}</AlertTitle>
              </Alert>

              <section className="flex flex-col gap-2">
                <h3 className="text-label text-foreground">
                  {t("admin.automations.preview.bodyLabel")}
                </h3>
                <pre className="max-h-60 overflow-auto rounded-lg border border-border bg-muted p-3 text-small whitespace-pre-wrap text-foreground">
                  {bodyText}
                </pre>
              </section>

              {variableNames.length === 0 ? null : (
                <section className="flex flex-col gap-2">
                  <h3 className="text-label text-foreground">
                    {t("admin.automations.preview.variablesLabel")}
                  </h3>
                  <dl className="grid grid-cols-1 gap-1 text-caption sm:grid-cols-2">
                    {variableNames.map((name) => (
                      <div key={name} className="flex min-w-0 gap-1">
                        <dt className="shrink-0 font-medium text-foreground">{name}:</dt>
                        <dd className="truncate text-muted-foreground">{samples[name]}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}

              <form action={sendAction} className="flex flex-col gap-2 border-t border-border pt-4">
                <input type="hidden" name="ruleId" value={rule.id} />
                <Button type="submit" variant="secondary" disabled={sending}>
                  {sending ? <Spinner label="" /> : null}
                  {sending
                    ? t("admin.automations.preview.testSending")
                    : t("admin.automations.preview.testSend")}
                </Button>
                <p className="text-caption text-muted-foreground">
                  {t("admin.automations.preview.testNote")}
                </p>
                <AutomationFeedback state={sendState} />
              </form>
            </>
          )}

          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("admin.automations.preview.close")}
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
