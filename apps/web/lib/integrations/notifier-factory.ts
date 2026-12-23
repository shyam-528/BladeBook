/**
 * Notifier selection (Phase 5 T2).
 *
 * - Development and test always get the fake. Development must never message a
 *   real number (docs/SPEC.md §8, AGENTS.md), even if credentials happen to be
 *   present in the developer's environment.
 * - Any other environment (production and unknown values) gets the real
 *   adapters that are configured:
 *     WhatsApp  -> WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID
 *     Email     -> RESEND_API_KEY + RESEND_FROM_EMAIL
 *   SMS is never selected: DLT registration is not set up, so no adapter
 *   exists (lib/integrations/sms.ts).
 * - With nothing configured, a production-like environment gets the closed
 *   notifier: every send fails visibly. It never falls back to the fake.
 *
 * The environment is read at call time, like lib/integrations/payments, so
 * tests pass an explicit object.
 */

import { createEmailNotifier } from "./email";
import {
  createClosedNotifier,
  createClosedTextReplier,
  createCompositeNotifier,
  createFakeNotifier,
  createFakeTextReplier,
  type Notifier,
  type TextReplier,
} from "./notifier";
import { createWhatsAppNotifier, createWhatsAppTextReplier } from "./whatsapp";

export interface NotifierEnv {
  NODE_ENV?: string;
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

export interface NotifierFactoryOptions {
  /** Development fake output; defaults to console.info. */
  log?: (line: string) => void;
}

function value(input: string | undefined): string {
  return (input ?? "").trim();
}

/** The notifier for this environment. Never throws; fail-closed instead. */
export function selectNotifier(
  env: NotifierEnv = process.env,
  options: NotifierFactoryOptions = {},
): Notifier {
  const environment = env.NODE_ENV ?? "development";

  if (environment === "development" || environment === "test") {
    return createFakeNotifier({
      environment,
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  }

  const adapters: Notifier[] = [];
  const whatsappToken = value(env.WHATSAPP_TOKEN);
  const whatsappPhoneNumberId = value(env.WHATSAPP_PHONE_NUMBER_ID);

  if (whatsappToken.length > 0 && whatsappPhoneNumberId.length > 0) {
    adapters.push(
      createWhatsAppNotifier({ token: whatsappToken, phoneNumberId: whatsappPhoneNumberId }),
    );
  }

  const resendApiKey = value(env.RESEND_API_KEY);
  const resendFrom = value(env.RESEND_FROM_EMAIL);

  if (resendApiKey.length > 0 && resendFrom.length > 0) {
    adapters.push(createEmailNotifier({ apiKey: resendApiKey, from: resendFrom }));
  }

  return adapters.length === 0 ? createClosedNotifier() : createCompositeNotifier(adapters);
}

/**
 * The free-form text replier for the A11 bot (Phase 7 T1).
 *
 * Same environment rule as the notifier: development and test always get the
 * fake (no real number is ever messaged from development), and a
 * production-like environment gets the real WhatsApp adapter only when it is
 * configured, otherwise the closed replier. Email and SMS cannot carry a
 * WhatsApp service reply, so they are never selected here.
 */
export function selectTextReplier(
  env: NotifierEnv = process.env,
  options: NotifierFactoryOptions = {},
): TextReplier {
  const environment = env.NODE_ENV ?? "development";

  if (environment === "development" || environment === "test") {
    return createFakeTextReplier({
      environment,
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  }

  const whatsappToken = value(env.WHATSAPP_TOKEN);
  const whatsappPhoneNumberId = value(env.WHATSAPP_PHONE_NUMBER_ID);

  if (whatsappToken.length > 0 && whatsappPhoneNumberId.length > 0) {
    return createWhatsAppTextReplier({
      token: whatsappToken,
      phoneNumberId: whatsappPhoneNumberId,
    });
  }

  return createClosedTextReplier();
}
