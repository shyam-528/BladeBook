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
  "supabase/migrations/20261224100000_loyalty_referrals_coupons.sql",
  "supabase/migrations/20261225100000_retention_marketing_automation.sql",
  "supabase/migrations/20261226100000_operations_automations.sql",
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
  a20_loyalty: {
    stamp_count: "10",
    reward_line: "You earned your 10-visit reward - it is ready to use at the shop!",
  },
  a21_referral: {
    credit_line: "your friend completed their first visit, so you earned 5 points.",
  },
  a15_thank_you_review: {
    feedback_url: "https://honeyglow.example/feedback/abcdefghijklmnopqrstuvwx",
    google_review_line: "Leave a Google review too: https://g.page/r/example/review",
  },
  a16_complaint_alert: {
    rating: "2",
    customer_name: "Asha",
    comment_line: 'They wrote: "The wait was long."',
  },
  a17_rebooking_nudge: {
    staff_name: "Ravi",
    rebook_url: "https://honeyglow.example/book?service=haircut",
  },
  a18_win_back: {
    offer_line: "Use code WELCOME10 by Wednesday 31 December 2026.",
    rebook_url: "https://honeyglow.example/book?service=haircut",
  },
  a19_festival_greeting: {
    festival_name: "Pongal",
    coupon_line: "A gift for you: use code PONGAL100.",
  },
  a14_daily_cash_up: {
    cash_up_date: "Tuesday 23 December 2026",
    cash_total: "₹1,500",
    upi_total: "₹2,000",
    card_total: "₹500",
    other_total: "₹0",
    net_total: "₹4,000",
    barber_lines: "Ravi: ₹2,500; Vikram: ₹1,500",
    unpaid_lines: "10:30 AM Asha: ₹200 due",
  },
  a24_low_stock: {
    product_name: "Beard oil",
    sku: "OIL-1",
    stock_quantity: "2",
    reorder_level: "5",
  },
  a25_weekly_report: {
    week_label: "Mon 14 Dec - Sun 20 Dec",
    revenue_total: "₹12,000",
    bookings_count: "42",
    no_show_count: "3",
    no_show_rate: "6.5%",
    repeat_rate: "38%",
    busy_hours: "6 PM (9), 5 PM (7), 11 AM (5)",
  },
  a26_system_watch: {
    failure_kind: "Outbox message",
    failure_count: "3",
    failure_label: "a25_weekly_report",
    first_seen: "Mon 21 Dec 9:00 AM",
    last_seen: "Mon 21 Dec 9:45 AM",
    error_line: "channel_unavailable: channel_not_configured",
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
