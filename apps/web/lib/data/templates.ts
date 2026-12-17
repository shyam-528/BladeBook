/**
 * Message template reads (Phase 5 T2).
 *
 * `message_templates` holds one row per code and locale (the unique key is
 * `(code, language)` after the T2 migration), plus the ordered parameter names
 * the provider template expects. This module only reads; the owner edits
 * templates in the Phase 6 dashboard.
 *
 * Missing rows are not errors: the caller decides whether an inactive or
 * absent template is a skip or a dead letter.
 */

import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { MessageChannel } from "./outbox";

export const DEFAULT_TEMPLATE_LANGUAGE = "en";

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export interface MessageTemplateRecord {
  id: string;
  code: string;
  name: string;
  channel: MessageChannel;
  language: string;
  body: string;
  /** Ordered placeholder names for provider body parameters. */
  variables: string[];
  providerTemplateName: string | null;
  isActive: boolean;
}

type MessageTemplateRow = {
  id: string;
  code: string;
  name: string;
  channel: string;
  language: string;
  body: string;
  variables: unknown;
  provider_template_name: string | null;
  is_active: boolean;
};

const TEMPLATE_COLUMNS =
  "id, code, name, channel, language, body, variables, provider_template_name, is_active";

function mapChannel(value: string): MessageChannel {
  return value === "sms" || value === "email" ? value : "whatsapp";
}

/** The variables column is an ordered JSON array of placeholder names. */
export function parseTemplateVariables(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const names: string[] = [];

  for (const entry of value) {
    if (typeof entry === "string" && entry.trim().length > 0 && !names.includes(entry.trim())) {
      names.push(entry.trim());
    }
  }

  return names;
}

/** Lower-cased locale tag, defaulting to English. */
export function normalizeTemplateLanguage(language: string | undefined): string {
  return language?.trim().toLowerCase() || DEFAULT_TEMPLATE_LANGUAGE;
}

function mapTemplate(row: MessageTemplateRow): MessageTemplateRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    channel: mapChannel(row.channel),
    language: row.language,
    body: row.body,
    variables: parseTemplateVariables(row.variables),
    providerTemplateName: row.provider_template_name,
    isActive: row.is_active,
  };
}

/**
 * The active template for a code and locale, falling back to English.
 *
 * An exact locale wins; otherwise the English row is used. `null` means no
 * active template exists in either locale.
 */
export async function findActiveTemplate(input: {
  code: string;
  language?: string;
}): Promise<DataResult<MessageTemplateRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  const language = normalizeTemplateLanguage(input.language);
  const languages = language === DEFAULT_TEMPLATE_LANGUAGE
    ? [DEFAULT_TEMPLATE_LANGUAGE]
    : [language, DEFAULT_TEMPLATE_LANGUAGE];

  try {
    const { data, error } = await admin
      .from("message_templates")
      .select(TEMPLATE_COLUMNS)
      .eq("code", input.code)
      .eq("is_active", true)
      .in("language", languages)
      .order("language", { ascending: true });

    if (error) {
      return FAILED;
    }

    const rows = ((data ?? []) as MessageTemplateRow[]).map(mapTemplate);

    return ok(
      rows.find((row) => row.language === language) ??
        rows.find((row) => row.language === DEFAULT_TEMPLATE_LANGUAGE) ??
        null,
    );
  } catch {
    return FAILED;
  }
}

/** Every template (active or not) for the Phase 6 admin list, by code and locale. */
export async function listMessageTemplates(): Promise<DataResult<MessageTemplateRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("message_templates")
      .select(TEMPLATE_COLUMNS)
      .order("code", { ascending: true })
      .order("language", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as MessageTemplateRow[]).map(mapTemplate));
  } catch {
    return FAILED;
  }
}
