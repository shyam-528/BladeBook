/**
 * Message template services (Phase 5 T2).
 *
 * Wraps the data-layer reads with the decisions the worker and the future
 * admin UI need:
 *
 * - locale lookup with an English fallback (reported, never silent);
 * - all-or-nothing rendering through the existing renderer;
 * - payload validation: every placeholder in the body must have a value;
 * - a definition check: the declared parameter order must match the body, or a
 *   provider template would receive shifted parameters.
 *
 * No template text is seeded here (T3-T5 own the A1-A22 copy).
 */

import {
  orderedTemplateValues,
  renderTemplate,
  templateDefinitionIssues,
  templateVariables,
  type ParameterValuesResult,
  type RenderResult,
  type TemplateDefinitionIssues,
} from "@/lib/automation/templates";
import {
  findActiveTemplate,
  listMessageTemplates,
  normalizeTemplateLanguage,
  type MessageTemplateRecord,
} from "@/lib/data/templates";
import { serviceError, type ServiceResult } from "./errors";

export interface ResolvedTemplate {
  template: MessageTemplateRecord;
  requestedLanguage: string;
  /** True when the requested locale was missing and English was used. */
  usedFallback: boolean;
}

/** The active template for a code and locale (English fallback), or a 404. */
export async function getActiveTemplate(input: {
  code: string;
  language?: string;
}): Promise<ServiceResult<ResolvedTemplate>> {
  const requestedLanguage = normalizeTemplateLanguage(input.language);
  const found = await findActiveTemplate({ code: input.code, language: requestedLanguage });

  if (found.status === "error") {
    return {
      status: "error",
      error: serviceError(
        "AUTOMATION_UNAVAILABLE",
        "The automation templates are unavailable right now.",
        503,
      ),
    };
  }

  if (found.data === null) {
    return {
      status: "error",
      error: serviceError(
        "TEMPLATE_NOT_FOUND",
        `No active template exists for ${input.code}.`,
        404,
      ),
    };
  }

  return {
    status: "ok",
    data: {
      template: found.data,
      requestedLanguage,
      usedFallback: found.data.language !== requestedLanguage,
    },
  };
}

/** Every template for the admin list (no UI yet). */
export async function listTemplatesForAdmin(): Promise<ServiceResult<MessageTemplateRecord[]>> {
  const templates = await listMessageTemplates();

  if (templates.status === "error") {
    return {
      status: "error",
      error: serviceError(
        "AUTOMATION_UNAVAILABLE",
        "The automation templates are unavailable right now.",
        503,
      ),
    };
  }

  return { status: "ok", data: templates.data };
}

/** All-or-nothing render of a template body; missing values send nothing. */
export function renderTemplateMessage(
  template: Pick<MessageTemplateRecord, "body">,
  variables: Record<string, unknown>,
): RenderResult {
  return renderTemplate(template.body, variables);
}

export type TemplatePayloadCheck =
  | { status: "ok"; placeholders: string[] }
  | { status: "error"; missing: string[] };

/**
 * Validates that every placeholder used by the template is provided by the
 * payload (null and undefined count as missing; an empty string is a value).
 */
export function validateTemplatePayload(
  template: Pick<MessageTemplateRecord, "body">,
  payload: Record<string, unknown>,
): TemplatePayloadCheck {
  const placeholders = templateVariables(template.body);
  const missing = placeholders.filter((name) => {
    const value = payload[name];

    return value === null || value === undefined;
  });

  return missing.length === 0
    ? { status: "ok", placeholders }
    : { status: "error", missing };
}

/**
 * Values for a provider template's positional parameters, in declared order.
 * A missing value returns every missing name and no values.
 */
export function templateParameterValues(
  template: Pick<MessageTemplateRecord, "variables">,
  variables: Record<string, unknown>,
): ParameterValuesResult {
  return orderedTemplateValues(template.variables, variables);
}

/** Placeholders not declared, and declared parameters not used by the body. */
export function checkTemplateDefinition(
  template: Pick<MessageTemplateRecord, "body" | "variables">,
): TemplateDefinitionIssues {
  return templateDefinitionIssues(template.body, template.variables);
}
