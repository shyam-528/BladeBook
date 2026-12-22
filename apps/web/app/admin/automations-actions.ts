"use server";

import { revalidatePath } from "next/cache";
import type { ZodError } from "zod";

import { requireAdminArea } from "@/lib/admin/auth";
import {
  automationTestSendSchema,
  automationTimingFormSchema,
  automationToggleFormSchema,
} from "@/lib/admin/automations-schemas";
import {
  sendTestAutomationMessage,
  setAutomationEnabled,
  updateAutomationTiming,
} from "@/lib/server/admin-automations";
import type { ServiceError } from "@/lib/server/errors";

import type { AutomationActionState } from "./automations-action-state";

/**
 * Server actions for the Automations area (Phase 6 T5).
 *
 * Every action starts with `requireAdminArea("automations")` - the same
 * database-resolved owner guard the page uses - before it reads a form field.
 * The form is then parsed with Zod and the service re-validates and re-checks
 * the owner role before any read or write. Toggling and timing revalidate the
 * page; the test send changes nothing but is audited by the service.
 */

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function invalid(error: ZodError): AutomationActionState {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const key = issue.path.length === 0 ? "form" : issue.path.map(String).join(".");

    if (fieldErrors[key] === undefined) {
      fieldErrors[key] = issue.message;
    }
  }

  return { outcome: "error", code: "validation", fieldErrors };
}

function detailCode(details: unknown): string | null {
  if (typeof details !== "object" || details === null || !("code" in details)) {
    return null;
  }

  const code = (details as { code?: unknown }).code;

  return typeof code === "string" ? code : null;
}

function fromServiceError(error: ServiceError): AutomationActionState {
  switch (error.code) {
    case "FORBIDDEN":
      return { outcome: "error", code: "forbidden" };
    case "VALIDATION_ERROR":
      return { outcome: "error", code: "validation" };
    case "NOT_FOUND":
    case "TEMPLATE_NOT_FOUND":
      return { outcome: "error", code: "notFound" };
    case "STAFF_CONTACT_MISSING":
      return { outcome: "error", code: "noContact" };
    case "MESSAGE_CHANNEL_UNAVAILABLE":
      return { outcome: "error", code: "channelUnavailable" };
    case "TEST_SEND_FAILED": {
      const reason = detailCode(error.details);

      return {
        outcome: "error",
        code: "sendFailed",
        ...(reason === null ? {} : { values: { reason } }),
      };
    }
    default:
      return { outcome: "error", code: "unavailable" };
  }
}

/** Switches one rule on or off. */
export async function setAutomationEnabledAction(
  _previous: AutomationActionState,
  formData: FormData,
): Promise<AutomationActionState> {
  const actor = await requireAdminArea("automations");
  const parsed = automationToggleFormSchema.safeParse({
    id: text(formData, "id"),
    isEnabled: text(formData, "isEnabled"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  const result = await setAutomationEnabled(actor, parsed.data);

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidatePath("/admin/automations");

  return { outcome: "success", code: result.data.isEnabled ? "enabled" : "disabled" };
}

/** Saves the editable timing offset of one rule. */
export async function updateAutomationTimingAction(
  _previous: AutomationActionState,
  formData: FormData,
): Promise<AutomationActionState> {
  const actor = await requireAdminArea("automations");
  const parsed = automationTimingFormSchema.safeParse({
    id: text(formData, "id"),
    offsetMinutes: text(formData, "offsetMinutes"),
  });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  const result = await updateAutomationTiming(actor, parsed.data);

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  revalidatePath("/admin/automations");

  return { outcome: "success", code: "timingSaved" };
}

/** Sends one sample message to the signed-in staff member's own contact. */
export async function sendTestAutomationMessageAction(
  _previous: AutomationActionState,
  formData: FormData,
): Promise<AutomationActionState> {
  const actor = await requireAdminArea("automations");
  const parsed = automationTestSendSchema.safeParse({ ruleId: text(formData, "ruleId") });

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  const result = await sendTestAutomationMessage(actor, parsed.data);

  if (result.status === "error") {
    return fromServiceError(result.error);
  }

  return {
    outcome: "success",
    code: "testSent",
    values: {
      recipient: result.data.recipientMasked,
      channel: result.data.channel,
      template: result.data.templateCode,
    },
  };
}
