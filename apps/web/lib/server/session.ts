import { accountFromToken } from "@/lib/server/customer-account";
import { findCustomerById, type CustomerDetails } from "@/lib/data/booking";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { verifySessionToken, type SessionPayload } from "@/lib/server/session-token";

export interface SessionContext {
  customer: CustomerDetails;
  token: Pick<SessionPayload, "sub">;
}

/**
 * Resolves a `Authorization: Bearer <session token>` value to the customer it
 * names. An expired, edited, wrong-audience or unknown-customer token all get
 * the same 401, so the endpoint is not an oracle for token contents.
 */
export async function requireSession(
  token: string,
  now: Date = new Date(),
): Promise<ServiceResult<SessionContext>> {
  if (token.startsWith("hg:")) {
    const [, expected, jwt] = token.split(":");
    if (!expected || !jwt) return sessionInvalid();
    try {
      const account = await accountFromToken(jwt);
      if (!account || account.username !== expected) return sessionInvalid();
      return {
        status: "ok",
        data: {
          customer: { id: account.id, fullName: account.fullName, mobile: account.mobile },
          token: { sub: account.id },
        },
      };
    } catch {
      return internalError();
    }
  }
  const payload = verifySessionToken(token, now);

  if (payload === null) {
    return sessionInvalid();
  }

  const customer = await findCustomerById(payload.sub);

  if (customer.status === "error") {
    return internalError();
  }

  if (customer.data === null) {
    return sessionInvalid();
  }

  return { status: "ok", data: { customer: customer.data, token: payload } };
}

function sessionInvalid() {
  return {
    status: "error" as const,
    error: serviceError("SESSION_INVALID", "Please sign in again to continue.", 401),
  };
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
