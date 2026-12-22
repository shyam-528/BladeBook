import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  AUTOMATION_GROUPS,
  AUTOMATION_GROUP_FILTERS,
  automationCodeLabel,
  automationGroup,
  DELIVERY_LOG_LIMIT,
  isCriticalRule,
  isMarketingRule,
  timingBoundsForRule,
  type AutomationGroup,
  type AutomationGroupFilter,
  type AutomationLogFilters,
} from "@/lib/admin/automations";
import {
  MARKETING_MESSAGES_PER_MONTH,
  QUIET_HOURS_END,
  QUIET_HOURS_START,
} from "@/lib/automation/consent";
import { t, type MessageKey } from "@/lib/messages";
import { type AutomationRuleView, type AutomationsView } from "@/lib/server/admin-automations";

import { activityLabel, timingLabel } from "./automation-labels";
import { DeliveryLog } from "./delivery-log";
import { RuleSwitch } from "./rule-switch";
import { TemplatePreviewDialog } from "./template-preview-dialog";
import { TimingDialog } from "./timing-dialog";

const GROUP_LABEL_KEYS: Record<AutomationGroup, MessageKey> = {
  booking: "admin.automations.groups.booking",
  money: "admin.automations.groups.money",
  retention: "admin.automations.groups.retention",
  operations: "admin.automations.groups.operations",
  other: "admin.automations.groups.other",
};

const FILTER_LABEL_KEYS: Record<AutomationGroupFilter, MessageKey> = {
  all: "admin.automations.groups.all",
  booking: "admin.automations.groups.booking",
  money: "admin.automations.groups.money",
  retention: "admin.automations.groups.retention",
  operations: "admin.automations.groups.operations",
  other: "admin.automations.groups.other",
  failures: "admin.automations.groups.failures",
};

function hhmm(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

/** Keeps the log filters when the owner switches rule group. */
function groupHref(group: AutomationGroupFilter, filters: AutomationLogFilters): string {
  const params = new URLSearchParams();

  if (group !== "all") {
    params.set("group", group);
  }

  if (filters.rule !== "") {
    params.set("logRule", filters.rule);
  }

  if (filters.status !== "") {
    params.set("logStatus", filters.status);
  }

  if (filters.from !== "") {
    params.set("logFrom", filters.from);
  }

  if (filters.to !== "") {
    params.set("logTo", filters.to);
  }

  const query = params.toString();

  return query === "" ? "/admin/automations" : `/admin/automations?${query}`;
}

function logHrefForRule(code: string): string {
  return `/admin/automations?logRule=${encodeURIComponent(code)}#delivery-log`;
}

function RuleCard({ rule, timeZone }: { rule: AutomationRuleView; timeZone: string }) {
  const bounds = timingBoundsForRule(rule.code);

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-heading text-h3 break-words text-foreground">
              {automationCodeLabel(rule.code)} · {rule.name}
            </h3>
            <Badge variant={rule.isEnabled ? "brass" : "muted"}>
              {rule.isEnabled ? t("admin.automations.list.on") : t("admin.automations.list.off")}
            </Badge>
            {rule.template === null ? (
              <Badge variant="muted">{t("admin.automations.list.templateMissing")}</Badge>
            ) : (
              <>
                <Badge variant="outline">
                  {t("admin.automations.list.template", {
                    code: rule.template.code,
                    language: rule.template.language,
                  })}
                </Badge>
                {rule.template.isActive ? null : (
                  <Badge variant="muted">{t("admin.automations.list.templateInactive")}</Badge>
                )}
              </>
            )}
            {isMarketingRule(rule.code) ? (
              <Badge variant="outline">{t("admin.automations.list.marketingNote")}</Badge>
            ) : null}
          </div>

          {rule.description === null ? null : (
            <p className="max-w-prose text-small text-muted-foreground">{rule.description}</p>
          )}
          <p className="text-caption text-muted-foreground">
            {t("admin.automations.list.trigger", { event: rule.triggerEvent })}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <p className="text-small text-foreground">
              <span className="text-muted-foreground">
                {t("admin.automations.list.timingLabel")}:
              </span>{" "}
              {timingLabel(rule.timingOffsetMinutes)}
            </p>
            {bounds === null ? null : (
              <TimingDialog
                ruleId={rule.id}
                name={rule.name}
                offsetMinutes={rule.timingOffsetMinutes}
                bounds={bounds}
              />
            )}
          </div>

          <p className="text-small text-foreground">
            <span className="text-muted-foreground">
              {t("admin.automations.list.lastActivity")}:
            </span>{" "}
            {rule.lastActivity === null
              ? t("admin.automations.list.noActivity")
              : activityLabel(rule.lastActivity, timeZone)}
          </p>
        </div>

        <RuleSwitch
          ruleId={rule.id}
          name={rule.name}
          isEnabled={rule.isEnabled}
          isCritical={isCriticalRule(rule.code)}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <TemplatePreviewDialog
          rule={{
            id: rule.id,
            code: rule.code,
            name: rule.name,
            template: rule.template,
          }}
        />
        <Button asChild variant="ghost" size="sm">
          <Link
            href={logHrefForRule(rule.code)}
            aria-label={t("admin.automations.list.openLogLabel", { name: rule.name })}
          >
            {t("admin.automations.list.openLog")}
          </Link>
        </Button>
      </div>
    </li>
  );
}

/**
 * The Automations screen (docs/UX-JOURNEYS.md §6.4): the sending policy, the
 * group filters, every rule with its switch, timing, template preview and last
 * activity, then the delivery and failure log.
 *
 * Server component: it renders server data and composes the small client
 * pieces (switch, timing form, preview/test). The owner guard already ran in
 * the page and the service re-checked the role.
 */
export function AutomationsBoard({ view }: { view: AutomationsView }) {
  const sections =
    view.group === "failures"
      ? [{ key: "failures" as const, rules: view.rules }]
      : AUTOMATION_GROUPS.map((group) => ({
          key: group,
          rules: view.rules.filter((rule) => automationGroup(rule.code) === group),
        })).filter((section) => section.rules.length > 0);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.automations.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.automations.intro")}
        </p>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted-foreground">
          <li>
            {t("admin.automations.policy.quietHours", {
              start: hhmm(QUIET_HOURS_START),
              end: hhmm(QUIET_HOURS_END),
            })}
          </li>
          <li aria-hidden="true">·</li>
          <li>
            {t("admin.automations.policy.marketingCap", {
              count: MARKETING_MESSAGES_PER_MONTH,
            })}
          </li>
          <li aria-hidden="true">·</li>
          <li>{t("admin.automations.policy.stop")}</li>
        </ul>
      </header>

      <nav aria-label={t("admin.automations.groups.label")} className="border-b border-border">
        <ul className="flex gap-1 overflow-x-auto pb-1">
          {AUTOMATION_GROUP_FILTERS.map((filter) => {
            const active = view.group === filter;

            return (
              <li key={filter} className="shrink-0">
                <Link
                  href={groupHref(filter, view.filters)}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-touch items-center rounded-lg px-3 text-label whitespace-nowrap transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                    active
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {t(FILTER_LABEL_KEYS[filter])}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <p className="text-caption text-muted-foreground">
        {t("admin.automations.list.catalogueNote")}
      </p>

      {view.rules.length === 0 ? (
        view.hasRules ? (
          <EmptyState
            title={t("admin.automations.empty.filteredTitle")}
            description={t("admin.automations.empty.filteredDescription")}
          />
        ) : (
          <EmptyState
            title={t("admin.automations.empty.title")}
            description={t("admin.automations.empty.description")}
          />
        )
      ) : (
        <div className="flex flex-col gap-6">
          {sections.map((section) => (
            <section
              key={section.key}
              aria-labelledby={`automation-group-${section.key}`}
              className="flex flex-col gap-3"
            >
              <h2
                id={`automation-group-${section.key}`}
                className="font-heading text-h2 text-foreground"
              >
                {section.key === "failures"
                  ? t("admin.automations.groups.failures")
                  : t(GROUP_LABEL_KEYS[section.key])}
              </h2>
              <ul className="flex flex-col gap-3">
                {section.rules.map((rule) => (
                  <RuleCard key={rule.id} rule={rule} timeZone={view.timeZone} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <DeliveryLog
        log={view.log}
        failed={view.failed}
        filters={view.filters}
        ruleOptions={view.ruleOptions}
        timeZone={view.timeZone}
        logLimit={DELIVERY_LOG_LIMIT}
      />
    </div>
  );
}
