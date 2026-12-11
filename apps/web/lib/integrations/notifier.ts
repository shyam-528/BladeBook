/**
 * Notifier boundary (Phase 3 T3).
 *
 * Phase 5 adds the real WhatsApp/SMS/email adapters behind this interface.
 * Until then the fake sender logs the OTP server-side in development only.
 * In production it does nothing: the code is never logged, returned or sent
 * anywhere else (docs/SPEC.md §2 rule 8).
 */

export interface OtpMessage {
  mobile: string;
  code: string;
}

export async function sendOtpMessage(message: OtpMessage): Promise<void> {
  if (process.env.NODE_ENV !== "development") {
    return;
  }

  // Development only: the fake sender stands in for WhatsApp/SMS.
  console.info(`[fake-notifier] OTP for ${maskMobile(message.mobile)}: ${message.code}`);
}

/** Keeps the full number out of development logs. */
export function maskMobile(mobile: string): string {
  return mobile.length <= 4 ? "****" : `${"*".repeat(mobile.length - 4)}${mobile.slice(-4)}`;
}
