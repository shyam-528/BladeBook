import { randomUUID } from "node:crypto";

import type { AdminStaffIdentity } from "@/lib/admin/access";
import {
  automationGroup,
  maskRecipient,
  parseLogFilters,
  sampleTemplateValues,
  timingBoundsForRule,
  DELIVERY_LOG_LIMIT,
  FAILED_MESSAGE_LIMIT,
  type AutomationGroupFilter,
  type AutomationLogFilters,
} from "@/lib/admin/automations";
import {
  automationTestSendSchema,
  automationTimingSchema,
  automationToggleSchema,
  type AutomationTimingInput,
  type AutomationToggleInput,
} from "@/lib/admin/automations-schemas";
import { can } from "@/lib/admin/permissions";
import { SHOP_TIME_ZONE, dayWindow } from "@/lib/admin/today";
import { routeMessageChannel } from "@/lib/automation/channels";
import { renderTemplate, templateVariables } from "@/lib/automation/templates";
import { insertAuditLog } from "@/lib/data/booking";
import {
  findAutomationRuleById,
  findLatestDeliveryEventForRule,
  findStaffContactSelf,
  listAdminDeliveryEvents,
  listAutomationRules,
  listFailedOutboxMessages,
  updateAutomationRuleEnabled,
  updateAutomationRuleTiming,
  type AutomationRuleRecord,
  type DeliveryLogRecord,
  type FailedMessageRecord,
  type LatestDeliveryEventRecord,
  type RuleToggleRecord,
} from "@/lib/data/admin-automations";
import { selectNotifier } from "@/lib/integrations/notifier-factory";
import type { NotificationChannel, NotifierSendResult } from "@/lib/integrations/notifier";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Automations services (Phase 6 T5, docs/SPEC.md §2 rule 9, §7, §8, §10;
 * UX §6.4).
 *
 * Every function takes the actor resolved by `requireAdminArea("automations")`
 * and re-applies the role matrix before touching data - the guard in the page
 * or server action is the entry check, this is the decision. Row-level
 * security enforces the same owner-only rule again on every table.
 *
 * Owner control: the list shows every rule (enabled or not), its timing, its
 * template and its last delivery activity; the owner can switch a rule, edit
 * its timing and send a test. A test message only ever goes to the signed-in
 * staff member's own contact, never to a customer.
 */

export type AutomationsActor = Pick<AdminStaffIdentity, "staffId" | "displayName" | "role">;

// ---------------------------------------------------------------------------
// Rule list
// ---------------------------------------------------------------------------

export interface AutomationRuleView extends AutomationRuleRecord {
  lastActivity: LatestDeliveryEventRecord | null;
}

export interface AutomationRuleOption {
  code: string;
  name: string;
}

export interface AutomationsView {
  rules: AutomationRuleView[];
  /** Every rule code, for the log filter even when the list is filtered. */
  ruleOptions: AutomationRuleOption[];
  log: DeliveryLogRecord[];
  failed: FailedMessageRecord[];
  filters: AutomationLogFilters;
  group: AutomationGroupFilter;
  hasRules: boolean;
  timeZone: string;
}

export interface LoadAutomationsInput {
  group?: AutomationGroupFilter;
  logFilters?: Partial<AutomationLogFilters>;
}

function matchesGroup(rule: AutomationRuleView, group: AutomationGroupFilter): boolean {
  if (group === "all") {
    return true;
  }

  if (group === "failures") {
    return rule.lastActivity?.status === "failed" || rule.lastActivity?.status === "unknown";
  }

  return automationGroup(rule.code) === group;
}

/** One read for the whole Automations screen: rules, activity and the log. */
export async function loadAutomations(
  actor: AutomationsActor,
  input: LoadAutomationsInput = {},
): Promise<ServiceResult<AutomationsView>> {
  if (!can(actor.role, "automations.view")) {
    return forbidden();
  }

  const group = input.group ?? "all";
  const filters = parseLogFilters(input.logFilters ?? {});
  const rulesResult = await listAutomationRules();

  if (rulesResult.status === "error") {
    return unavailable();
  }

  const activities = await Promise.all(
    rulesResult.data.map((rule) => findLatestDeliveryEventForRule(rule.code)),
  );

  if (activities.some((activity) => activity.status === "error")) {
    return unavailable();
  }

  const rules: AutomationRuleView[] = rulesResult.data.map((rule, index) => {
    const activity = activities[index];

    return {
      ...rule,
      lastActivity: activity !== undefined && activity.status === "ok" ? activity.data : null,
    };
  });

  const fromWindow = filters.from === "" ? null : dayWindow(filters.from, SHOP_TIME_ZONE);
  const toWindow = filters.to === "" ? null : dayWindow(filters.to, SHOP_TIME_ZONE);

  const logQuery = {
    ruleCode: filters.rule === "" ? null : filters.rule,
    status: filters.status === "" ? null : filters.status,
    fromIso: fromWindow?.startsAt ?? null,
    toIso: toWindow?.endsAt ?? null,
    limit: DELIVERY_LOG_LIMIT,
  };

  const showFailures = filters.status === "" || filters.status === "failed";
  const [log, failed] = await Promise.all([
    listAdminDeliveryEvents(logQuery),
    showFailures
      ? listFailedOutboxMessages({
          ruleCode: logQuery.ruleCode,
          fromIso: logQuery.fromIso,
          toIso: logQuery.toIso,
          limit: FAILED_MESSAGE_LIMIT,
        })
      : Promise.resolve({ status: "ok" as const, data: [] }),
  ]);

  if (log.status === "error" || failed.status === "error") {
    return unavailable();
  }

  return ok({
    rules: rules.filter((rule) => matchesGroup(rule, group)),
    ruleOptions: rulesResult.data.map((rule) => ({ code: rule.code, name: rule.name })),
    log: log.data,
    failed: failed.data,
    filters,
    group,
    hasRules: rulesResult.data.length > 0,
    timeZone: SHOP_TIME_ZONE,
  });
}

// ---------------------------------------------------------------------------
// Toggle
// ---------------------------------------------------------------------------

export async function setAutomationEnabled(
  actor: AutomationsActor,
  input: AutomationToggleInput,
): Promise<ServiceResult<RuleToggleRecord>> {
  if (!can(actor.role, "automations.toggle")) {
    return forbidden();
  }

  const parsed = automationToggleSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the automation and try again.");
  }

  const rule = await findAutomationRuleById(parsed.data.id);

  if (rule.status === "error") {
    return unavailable();
  }

  if (rule.data === null) {
    return notFound();
  }

  const written = await updateAutomationRuleEnabled(parsed.data.id, parsed.data.isEnabled);

  if (written.status === "not_found") {
    return notFound();
  }

  if (written.status === "error") {
    return unavailable();
  }

  await audit(
    actor,
    written.data.isEnabled ? "automation.rule.enable" : "automation.rule.disable",
    written.data.id,
    { isEnabled: rule.data.isEnabled },
    { isEnabled: written.data.isEnabled },
  );

  return ok(written.data);
}

// ---------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------

export async function updateAutomationTiming(
  actor: AutomationsActor,
  input: AutomationTimingInput,
): Promise<ServiceResult<{ code: string; timingOffsetMinutes: number }>> {
  if (!can(actor.role, "automations.timing")) {
    return forbidden();
  }

  const parsed = automationTimingSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the timing and try again.");
  }

  const rule = await findAutomationRuleById(parsed.data.id);

  if (rule.status === "error") {
    return unavailable();
  }

  if (rule.data === null) {
    return notFound();
  }

  const bounds = timingBoundsForRule(rule.data.code);

  if (bounds === null) {
    return validation("This automation has no editable timing.");
  }

  if (parsed.data.offsetMinutes < bounds.min || parsed.data.offsetMinutes > bounds.max) {
    return validation("The timing is outside the allowed range for this automation.");
  }

  const written = await updateAutomationRuleTiming(parsed.data.id, parsed.data.offsetMinutes);

  if (written.status === "not_found") {
    return notFound();
  }

  if (written.status === "error") {
    return unavailable();
  }

  await audit(
    actor,
    "automation.rule.timing",
    written.data.id,
    { timingOffsetMinutes: rule.data.timingOffsetMinutes },
    { timingOffsetMinutes: written.data.timingOffsetMinutes },
  );

  return ok({
    code: written.data.code,
    timingOffsetMinutes: parsed.data.offsetMinutes,
  });
}

// ---------------------------------------------------------------------------
// Test send (to the signed-in staff member, never a customer)
// ---------------------------------------------------------------------------

export interface TestSendSuccess {
  channel: NotificationChannel;
  /** Masked; the raw staff contact is not returned to the page. */
  recipientMasked: string;
  templateCode: string;
}

function toChannel(value: string | null | undefined): NotificationChannel {
  return value === "sms" || value === "email" ? value : "whatsapp";
}

/**
 * Sends one sample message of a rule's template through the real notifier
 * selection to the signed-in staff member's own mobile or email.
 *
 * - Never a customer: the only recipient source is the actor's own staff row.
 * - Development gets the fake notifier (it logs a masked line); a production
 *   environment without a configured channel fails visibly, never silently.
 * - The rendered body uses clearly fake sample values, not customer data.
 */
export async function sendTestAutomationMessage(
  actor: AutomationsActor,
  input: { ruleId: string },
): Promise<ServiceResult<TestSendSuccess>> {
  if (!can(actor.role, "automations.test_send")) {
    return forbidden();
  }

  const parsed = automationTestSendSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the automation and try again.");
  }

  const rule = await findAutomationRuleById(parsed.data.ruleId);

  if (rule.status === "error") {
    return unavailable();
  }

  if (rule.data === null) {
    return notFound();
  }

  const template = rule.data.template;

  if (template === null) {
    return {
      status: "error",
      error: serviceError(
        "TEMPLATE_NOT_FOUND",
        "This automation has no linked message template.",
        404,
      ),
    };
  }

  const contact = await findStaffContactSelf(actor.staffId);

  if (contact.status === "error") {
    return unavailable();
  }

  const mobile = contact.data?.mobile?.trim() ?? "";
  const email = contact.data?.email?.trim() ?? "";
  const recipient = mobile !== "" ? mobile : email;

  if (contact.data === null || recipient === "") {
    return {
      status: "error",
      error: serviceError(
        "STAFF_CONTACT_MISSING",
        "Your staff profile has no mobile or email for a test message.",
        422,
      ),
    };
  }

  const requested: NotificationChannel = mobile !== "" ? "whatsapp" : "email";
  const notifier = selectNotifier();
  const route = routeMessageChannel({
    requested,
    templateChannel: toChannel(template.channel),
    configured: notifier.channels,
    recipient,
    audience: "owner",
    kind: "utility",
  });

  if (route.status === "unavailable") {
    return {
      status: "error",
      error: serviceError(
        "MESSAGE_CHANNEL_UNAVAILABLE",
        "No messaging channel is configured for a test message.",
        503,
        { reason: route.reason },
      ),
    };
  }

  const variableNames = [...new Set([...template.variables, ...templateVariables(template.body)])];
  const variables = sampleTemplateValues(variableNames);
  const rendered = renderTemplate(template.body, variables);

  if (rendered.status === "error") {
    return {
      status: "error",
      error: serviceError(
        "TEST_SEND_FAILED",
        "The template is missing values for its variables.",
        422,
        { code: "template_variables_missing", missing: rendered.missing },
      ),
    };
  }

  let result: NotifierSendResult;

  try {
    result = await notifier.send({
      channel: route.channel,
      recipient,
      templateCode: template.code,
      providerTemplateName: template.providerTemplateName ?? undefined,
      templateVariables: template.variables,
      language: template.language,
      subject: template.name,
      body: rendered.text,
      variables,
      idempotencyKey: `admin_test:${rule.data.id}:${randomUUID()}`,
    });
  } catch {
    // A thrown adapter is an unknown outcome, never a safe retry.
    result = { status: "uncertain", error: "The notifier threw an error." };
  }

  const baseAudit = {
    ruleCode: rule.data.code,
    templateCode: template.code,
    channel: route.channel,
  };

  if (result.status === "sent") {
    await audit(actor, "automation.test_send", rule.data.id, undefined, {
      ...baseAudit,
      outcome: "sent",
    });

    return ok({
      channel: route.channel,
      recipientMasked: maskRecipient(recipient),
      templateCode: template.code,
    });
  }

  const code =
    result.status === "uncertain" ? "unknown_outcome" : (result.code ?? "provider_error");

  await audit(actor, "automation.test_send", rule.data.id, undefined, {
    ...baseAudit,
    outcome: result.status === "uncertain" ? "unknown" : "failed",
    code,
  });

  return {
    status: "error",
    error: serviceError("TEST_SEND_FAILED", "The test message was not sent.", 502, { code }),
  };
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Best effort, like the rest of the app: a failed audit never undoes a change. */
async function audit(
  actor: AutomationsActor,
  action: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
): Promise<void> {
  await insertAuditLog({
    action,
    entityTable: "automation_rules",
    entityId,
    actorRole: `staff_${actor.role}`,
    actorStaffId: actor.staffId,
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  });
}

function ok<T>(data: T): ServiceResult<T> {
  return { status: "ok", data };
}

function forbidden(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("FORBIDDEN", "Only the owner can manage automations.", 403),
  };
}

function notFound(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("NOT_FOUND", "That automation no longer exists. Reload the page.", 404),
  };
}

function validation(message: string): ServiceResult<never> {
  return { status: "error", error: serviceError("VALIDATION_ERROR", message, 400) };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "AUTOMATION_UNAVAILABLE",
      "Automations are unavailable right now. Please try again.",
      503,
    ),
  };
}
