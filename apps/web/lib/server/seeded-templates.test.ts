// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { orderedTemplateValues, renderTemplate, templateDefinitionIssues } from "@/lib/automation/templates";
import { buildTemplateVariables } from "./outbox-worker";

/**
 * Every seeded message template renders with the payload its automation
 * actually enqueues.
 *
 * The template rows are read from the migration seeds (the same source the
 * local database is built from), so a renamed or added placeholder fails here
 * instead of dead-lettering at send time with `template_variables_missing`.
 * The payloads mirror the enqueue services: keys are the template's variable
 * names, and the worker derives `customer_name`, `appointment_time` and
 * `amount` from the row.
 *
 * The seeds are the base inserts; later body-only migrations do not change
 * the variable lists this test checks.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const SEED_FILES = [
  "supabase/migrations/20261215110000_payment_automation_reference.sql",
  "supabase/migrations/20261217110000_booking_automation_reference.sql",
  "supabase/migrations/20261217120000_operations_automation_reference.sql",
];

interface SeededTemplate {
  code: string;
  body: string;
  variables: string[];
}

/** `('code', 'name', 'whatsapp', 'en', 'body', '["variables"]'::jsonb, true)` */
const TEMPLATE_INSERT =
  /\('([a-z0-9_]+)',\s*'[^']*',\s*'whatsapp',\s*'en',\s*'((?:[^']|'')*)',\s*'(\[[^']*\])'::jsonb/g;

function seededTemplates(): SeededTemplate[] {
  const templates: SeededTemplate[] = [];

  for (const file of SEED_FILES) {
    const sql = readFileSync(path.join(repoRoot, file), "utf8");

    for (const match of sql.matchAll(TEMPLATE_INSERT)) {
      const [, code, rawBody, rawVariables] = match;

      if (code === undefined || rawBody === undefined || rawVariables === undefined) {
        continue;
      }

      templates.push({
        code,
        body: rawBody.replaceAll("''", "'"),
        variables: JSON.parse(rawVariables) as string[],
      });
    }
  }

  return templates;
}

/**
 * The payload each automation enqueues, one entry per seeded template code
 * (see the payload block in booking-automation, operations-automation,
 * automation-scan and payments-webhook). Extra operational keys are omitted:
 * only what a template can use matters here.
 */
const REPRESENTATIVE_PAYLOADS: Record<string, Record<string, unknown>> = {
  a1_booking_confirmation: {
    staff_name: "Ravi",
    services: "Haircut + Beard trim",
    amountPaise: 20000,
    manage_url: "https://honeyglow.example/my-bookings",
    calendar_line: "Add to calendar: https://honeyglow.example/api/v1/bookings/1/calendar.ics",
  },
  a2_day_before_reminder: {
    staff_name: "Ravi",
    manage_url: "https://honeyglow.example/my-bookings",
  },
  a3_final_reminder: {
    staff_name: "Ravi",
    map_url: "https://www.google.com/maps/search/?api=1&query=Walajapet",
  },
  a4_booking_change: {
    change_summary: "your HoneyGlow booking moved from Wed 17 Dec at 10:30 AM to Sat 19 Dec at 11:00 AM with Ravi.",
    staff_name: "Ravi",
    manage_url: "https://honeyglow.example/my-bookings",
  },
  a4_barber_change: {
    staff_name: "Ravi",
    change_summary: "Asha's booking moved from Wed 17 Dec at 10:30 AM to Sat 19 Dec at 11:00 AM.",
    customer_name: "Asha",
  },
  a6_waitlist_offer: {
    offer_time: "Sat 19 Dec at 10:30 AM",
    claim_deadline: "Sat 19 Dec at 10:45 AM",
    claim_minutes: 15,
    shop_phone: "+91 95383 29732",
  },
  a7_late_alert: {
    staff_name: "Ravi",
    minutes_late: 12,
    shop_phone: "+91 95383 29732",
    manage_url: "https://honeyglow.example/my-bookings",
  },
  a7_late_desk_alert: {
    staff_name: "Ravi",
    customer_name: "Asha",
    minutes_late: 12,
  },
  a9_queue_next: { ticket: "W-014", position: 2 },
  a10_barber_absence: {
    staff_name: "Ravi",
    manage_url: "https://honeyglow.example/my-bookings",
    shop_phone: "+91 95383 29732",
  },
  a10_barber_absence_owner: {
    staff_name: "Ravi",
    absence_period: "Sat 19 Dec at 10:00 AM to Sat 19 Dec at 2:00 PM",
    affected_count: 3,
    unresolved_lines: "Sat 19 Dec at 10:30 AM - Asha: no mobile number",
  },
  a22_staff_schedule: {
    staff_name: "Ravi",
    schedule_date: "Sat 19 Dec",
    appointment_count: 6,
    schedule_lines: "10:30 AM Asha (Haircut)\n11:00 AM Vikram (Beard trim)",
  },
  a12_payment_receipt: { payment_id: "pay_N8x2Example", amountPaise: 20000 },
  a13_refund: {
    refund_id: "rfnd_N8x2Example",
    refund_status: "processed",
    amountPaise: 10000,
  },
};

const APPOINTMENT_START = "2031-03-13T05:30:00.000Z";
const templates = seededTemplates();

describe("seeded message templates", () => {
  it("finds every seeded template in the migrations", () => {
    expect(templates.map((template) => template.code).sort()).toEqual(
      Object.keys(REPRESENTATIVE_PAYLOADS).sort(),
    );
  });

  it("declares exactly the placeholders its body uses", () => {
    for (const template of templates) {
      expect(
        templateDefinitionIssues(template.body, template.variables),
        template.code,
      ).toEqual({ undeclared: [], unused: [] });
    }
  });

  it.each(templates.map((template) => [template.code, template] as const))(
    "%s renders fully with its automation's payload",
    (code, template) => {
      const payload = REPRESENTATIVE_PAYLOADS[code];

      expect(payload, `no representative payload for ${code}`).toBeDefined();

      const variables = buildTemplateVariables({
        payload: payload ?? {},
        customerName: "Asha",
        appointmentStartsAt: APPOINTMENT_START,
        timeZone: "Asia/Kolkata",
      });

      // The local body (preview, delivery log) and the provider's positional
      // parameters use the same values: both must be complete.
      const rendered = renderTemplate(template.body, variables);
      expect(rendered.status === "error" ? rendered.missing : [], code).toEqual([]);

      const parameters = orderedTemplateValues(template.variables, variables);
      expect(parameters.status === "error" ? parameters.missing : [], code).toEqual([]);
    },
  );
});
