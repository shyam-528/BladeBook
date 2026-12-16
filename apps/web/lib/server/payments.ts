import {
  decideBookingPayment,
  decideRefund,
  isPaidStatus,
  type PaymentAmountDecision,
  type PaymentPurpose,
  type PaymentStatus,
  type RefundReason,
} from "@/lib/domain/payments";
import { buildReceipt, receiptNumberFor, type Receipt } from "@/lib/domain/receipt";
import {
  attachCustomerToHold,
  extendHoldForPayment,
  findAppointmentById,
  findCustomerById,
  findStaffName,
  getBookingSettings,
  confirmAppointmentAfterPayment,
  listAppointmentServices,
  SETTINGS_DEFAULTS,
  type AppointmentRecord,
  type BookingSettings,
  type CustomerDetails,
} from "@/lib/data/booking";
import {
  findPaymentById,
  findPaymentByIdempotencyKey,
  insertPayment,
  insertRefund,
  listPaymentsByAppointment,
  listRefundsByPayment,
  transitionPaymentStatus,
  updateRefundStatus,
  type PaymentRecord,
  type RefundRecord,
  type RefundStatus,
} from "@/lib/data/payments";
import { shop } from "@/lib/shop";
import { selectPaymentProvider } from "@/lib/integrations/payments";
import {
  isPaymentProviderError,
  type PaymentProvider,
  type ProviderPaymentStatus,
} from "@/lib/integrations/payments/types";
import { alternativesForAppointment } from "@/lib/server/appointment-alternatives";
import { depositForCustomer } from "@/lib/server/deposit";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { verifyManageToken } from "@/lib/server/manage-token";
import { requireSession } from "@/lib/server/session";
import { withSlotLock } from "@/lib/server/slot-lock";
import { isUuid } from "@/lib/server/validation";

/**
 * Payment flows and payment links (Phase 4 T2).
 *
 * ## What can move money
 *
 * Only `settlePaymentSuccess` changes a payment to `captured`, and it is only
 * meant to be called from the signature-verified Razorpay webhook (T3). No
 * browser-facing function here marks a payment paid: the API routes can start a
 * payment, read its stored status, and ask the provider what it thinks - the
 * last one is read-only and writes nothing (docs/SPEC.md §2 rule 6).
 *
 * ## Held until paid
 *
 * Confirming a booking with a payment due (A8 deposit or the prepay policy)
 * keeps the appointment `held`, extends the hold to the normal 5-minute payment
 * window and returns the provider's hosted link. The webhook confirms the
 * appointment after the money is captured. If the hold lapsed meanwhile, the
 * settlement re-checks the slot (the exclusion constraint decides) and refunds
 * automatically when it is gone.
 *
 * ## Idempotency
 *
 * The provider idempotency key is derived from the appointment and purpose
 * (`booking:<appointment id>:<purpose>`), with `:r<n>` for a new attempt after a
 * terminal failure. The `payments.idempotency_key` unique column is the second
 * guard: two concurrent requests end up on one row and one provider object.
 *
 * ## Refunds and receipts (T4)
 *
 * A refund stores its intent first (`pending` row with key `refund:<payment
 * id>`, or `:r<n>` after an earlier one) and only then calls the provider, so a
 * timeout can never lose the refund: the next attempt retries the same key.
 * Cancelling a paid booking inside the free window refunds it
 * (`refundForCancellation`, decided by `decideRefund`); a late cancellation
 * refunds nothing. Receipts are built from stored rows by
 * `buildReceiptForPayment` and read through `getPaymentReceipt`.
 */

const MAX_TOKEN_LENGTH = 200;
const MINUTE_MS = 60_000;

/** Payment rows that still await money: returned as-is instead of a new link. */
const OPEN_PAYMENT_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  "created",
  "pending",
  "authorized",
]);

/** Payment rows whose money arrived: nothing more to collect. */
const PAID_PAYMENT_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  "captured",
  "partially_refunded",
]);

/**
 * Payment rows that may still confirm their appointment. A fully refunded
 * payment is deliberately absent: its money is gone, so a late duplicate of
 * the capture event must never confirm a held slot.
 */
const CONFIRMABLE_PAYMENT_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  "captured",
  "partially_refunded",
]);

export interface PaymentSummary {
  paymentId: string;
  appointmentId: string;
  status: PaymentStatus;
  amountPaise: number;
  purpose: PaymentPurpose;
  /** Hosted provider page, when the payment was created as a link. */
  providerLinkUrl: string | null;
  providerOrderId: string | null;
  /**
   * When the payment window (the hold) ends. Paying later is still possible,
   * but the slot is re-checked and the payment refunded if it was taken.
   */
  expiresAt: string | null;
}

export interface InitiatePaymentResponse extends PaymentSummary {
  /** False when an existing payment row was returned (idempotent replay). */
  created: boolean;
}

export interface PaymentStatusView extends PaymentSummary {
  providerStatus: string | null;
  providerPaymentId: string | null;
  capturedAt: string | null;
}

export interface ProviderPaymentView {
  paymentId: string;
  status: ProviderPaymentStatus;
  providerStatus: string;
  amountPaise: number;
  amountRefundedPaise: number;
  method?: string;
  capturedAt?: string;
  /** Always false: a browser redirect never confirms a payment. */
  confirmed: false;
}

function toSummary(payment: PaymentRecord, expiresAt: string | null): PaymentSummary {
  return {
    paymentId: payment.id,
    appointmentId: payment.appointmentId ?? "",
    status: payment.status,
    amountPaise: payment.amountPaise,
    purpose: payment.purpose,
    providerLinkUrl: payment.providerLinkUrl,
    providerOrderId: payment.providerOrderId,
    expiresAt,
  };
}

function toStatusView(payment: PaymentRecord, expiresAt: string | null): PaymentStatusView {
  return {
    ...toSummary(payment, expiresAt),
    providerStatus: payment.providerStatus,
    providerPaymentId: payment.providerPaymentId,
    capturedAt: payment.capturedAt,
  };
}

// ---------------------------------------------------------------------------
// Provider plumbing
// ---------------------------------------------------------------------------

function paymentProvider(): ServiceResult<PaymentProvider> {
  try {
    return { status: "ok", data: selectPaymentProvider() };
  } catch {
    return {
      status: "error",
      error: serviceError(
        "PAYMENT_UNAVAILABLE",
        "Payments are unavailable right now. Please try again or call the shop.",
        503,
      ),
    };
  }
}

/**
 * Maps a provider failure to an API error. Retryable failures (network, 5xx,
 * 429) are 503 so the client can retry; a rejected request is 502 and needs a
 * human. Credentials never appear in the message.
 */
function providerFailure(error: unknown): ServiceResult<never> {
  if (isPaymentProviderError(error)) {
    if (
      error.code === "invalid_request" ||
      error.code === "invalid_amount" ||
      error.code === "invalid_response" ||
      (error.code === "http_error" && !error.retryable)
    ) {
      return {
        status: "error",
        error: serviceError(
          "PAYMENT_FAILED",
          "We could not start the payment. Please try again or call the shop.",
          502,
        ),
      };
    }
  }

  return {
    status: "error",
    error: serviceError(
      "PAYMENT_UNAVAILABLE",
      "Payment is temporarily unavailable. Please try again.",
      503,
    ),
  };
}

// ---------------------------------------------------------------------------
// Amount decision (server only)
// ---------------------------------------------------------------------------

interface AppointmentPaymentDecision {
  decision: PaymentAmountDecision;
  settings: BookingSettings;
}

async function decideForAppointment(
  appointment: AppointmentRecord,
  customer: CustomerDetails,
  now: Date,
): Promise<ServiceResult<AppointmentPaymentDecision>> {
  const settings = await getBookingSettings();

  if (settings.status === "error") {
    return {
      status: "error",
      error: serviceError(
        "PAYMENT_UNAVAILABLE",
        "Payments are unavailable right now. Please try again or call the shop.",
        503,
      ),
    };
  }

  const deposit = await depositForCustomer(customer.id, now, settings.data);

  return {
    status: "ok",
    data: {
      settings: settings.data,
      decision: decideBookingPayment({
        pricePaise: appointment.pricePaise,
        depositRequired: deposit.depositRequired,
        depositPaise: deposit.depositPaise > 0 ? deposit.depositPaise : settings.data.depositPaise,
        prepayRequired: settings.data.prepayRequired,
      }),
    },
  };
}

// ---------------------------------------------------------------------------
// Initiation
// ---------------------------------------------------------------------------

interface InitiateForRowInput {
  appointment: AppointmentRecord;
  customer: CustomerDetails;
  decision: PaymentAmountDecision;
  expiresAt: string | null;
  now: Date;
}

/**
 * Creates (or reuses) the provider link and the payment row for one
 * appointment and purpose. Serialised per appointment so two taps never create
 * two provider objects; the unique idempotency key is the cross-process guard.
 */
async function initiateForRow(
  input: InitiateForRowInput,
): Promise<ServiceResult<InitiatePaymentResponse>> {
  const provider = paymentProvider();

  if (provider.status === "error") {
    return provider;
  }

  return withSlotLock(
    `payment:${input.appointment.id}:${input.decision.purpose}`,
    async (): Promise<ServiceResult<InitiatePaymentResponse>> => {
      const existingRows = await listPaymentsByAppointment(input.appointment.id);

      if (existingRows.status === "error") {
        return internalError();
      }

      const reusable = existingRows.data.find(
        (row) => OPEN_PAYMENT_STATUSES.has(row.status) || PAID_PAYMENT_STATUSES.has(row.status),
      );

      if (reusable !== undefined) {
        return {
          status: "ok",
          data: { ...toSummary(reusable, input.expiresAt), created: false },
        };
      }

      const samePurpose = existingRows.data.filter(
        (row) => row.purpose === input.decision.purpose,
      );
      const attempt = samePurpose.length + 1;
      const baseKey = `booking:${input.appointment.id}:${input.decision.purpose}`;
      const idempotencyKey = attempt === 1 ? baseKey : `${baseKey}:r${attempt}`;

      const byKey = await findPaymentByIdempotencyKey(idempotencyKey);

      if (byKey.status === "error") {
        return internalError();
      }

      if (byKey.data !== null) {
        return {
          status: "ok",
          data: { ...toSummary(byKey.data, input.expiresAt), created: false },
        };
      }

      let link;

      try {
        link = await provider.data.createPaymentLink({
          amountPaise: input.decision.amountPaise,
          purpose: input.decision.purpose,
          idempotencyKey,
          description:
            input.decision.purpose === "deposit"
              ? "Booking deposit"
              : "Booking payment",
          customer: {
            name: input.customer.fullName,
            mobile: input.customer.mobile,
          },
          notes: {
            appointment_id: input.appointment.id,
            payment_purpose: input.decision.purpose,
          },
        });
      } catch (error) {
        return providerFailure(error);
      }

      const inserted = await insertPayment({
        appointmentId: input.appointment.id,
        customerId: input.customer.id,
        provider: link.provider,
        providerLinkId: link.providerLinkId,
        providerLinkUrl: link.shortUrl,
        providerStatus: link.status,
        amountPaise: input.decision.amountPaise,
        currency: link.currency,
        // The provider saying "paid" is never trusted here: only the verified
        // webhook moves a payment to captured (docs/SPEC.md §2 rule 6).
        status: "created",
        purpose: input.decision.purpose,
        idempotencyKey,
        notes: { link_status_at_creation: link.status },
      });

      if (inserted.status === "error") {
        return internalError();
      }

      return {
        status: "ok",
        data: { ...toSummary(inserted.data.payment, input.expiresAt), created: inserted.data.inserted },
      };
    },
  );
}

/**
 * The payment already started for this hold, if any - the idempotent answer to
 * a repeated confirm. Returns null when nothing awaits money.
 */
export async function resumePaymentForAppointment(
  appointment: AppointmentRecord,
  now: Date = new Date(),
): Promise<ServiceResult<PaymentSummary | null>> {
  const rows = await listPaymentsByAppointment(appointment.id);

  if (rows.status === "error") {
    return internalError();
  }

  const reusable = rows.data.find(
    (row) => OPEN_PAYMENT_STATUSES.has(row.status) || PAID_PAYMENT_STATUSES.has(row.status),
  );

  if (reusable === undefined) {
    return { status: "ok", data: null };
  }

  // Reading is enough: `now` is part of the signature for symmetry with the
  // other services and to keep the module deterministic in tests.
  void now;

  return { status: "ok", data: toSummary(reusable, appointment.holdExpiresAt) };
}

export interface StartPaymentInput {
  appointment: AppointmentRecord;
  /** The OTP-verified customer of this hold. */
  customer: CustomerDetails;
  now: Date;
}

/**
 * Called by confirm after the OTP verified the customer.
 *
 * Returns null when no payment is due (the default "pay at shop"): confirm
 * then confirms the booking as before. Otherwise it extends the hold to the
 * payment window, attaches the customer to the held row and returns the
 * payment link; the appointment stays `held`, never `confirmed`.
 */
export async function startPaymentForHeldAppointment(
  input: StartPaymentInput,
): Promise<ServiceResult<PaymentSummary | null>> {
  const { appointment, customer, now } = input;
  const decision = await decideForAppointment(appointment, customer, now);

  if (decision.status === "error") {
    return decision;
  }

  if (!decision.data.decision.requiresPayment) {
    return { status: "ok", data: null };
  }

  const minExpiresAt = new Date(
    now.getTime() + decision.data.settings.holdMinutes * MINUTE_MS,
  ).toISOString();
  const extended = await extendHoldForPayment(appointment.id, minExpiresAt);

  if (extended.status === "error") {
    return internalError();
  }

  if (extended.data === null) {
    // Another request confirmed or expired the hold between the checks.
    const again = await findAppointmentById(appointment.id);

    if (again.status === "ok" && again.data?.status === "confirmed") {
      return { status: "ok", data: null };
    }

    return holdExpired(appointment, now);
  }

  const attached = await attachCustomerToHold(appointment.id, customer.id);

  if (attached.status === "error") {
    return internalError();
  }

  if (!attached.data) {
    const again = await findAppointmentById(appointment.id);

    if (again.status === "ok" && again.data?.status === "confirmed") {
      return { status: "ok", data: null };
    }

    return holdExpired(appointment, now);
  }

  const initiated = await initiateForRow({
    appointment: { ...appointment, customerId: customer.id },
    customer,
    decision: decision.data.decision,
    expiresAt: extended.data,
    now,
  });

  return initiated.status === "error"
    ? initiated
    : { status: "ok", data: initiated.data };
}

export interface InitiatePaymentRequest {
  appointmentId: string;
}

/**
 * POST /api/v1/payments: starts (or resumes) the payment of one appointment.
 * Authenticated by that appointment's manage token or by the owning customer's
 * session. The amount is always decided here from stored data.
 */
export async function initiatePaymentForAppointment(
  token: string,
  request: InitiatePaymentRequest,
  now: Date = new Date(),
): Promise<ServiceResult<InitiatePaymentResponse>> {
  const authorized = await authorizeAppointment(token, request.appointmentId, now);

  if (authorized.status === "error") {
    return authorized;
  }

  const { appointment } = authorized.data;

  if (appointment.status === "confirmed") {
    const rows = await listPaymentsByAppointment(appointment.id);

    if (rows.status === "error") {
      return internalError();
    }

    const paid = rows.data.find((row) => PAID_PAYMENT_STATUSES.has(row.status));

    if (paid !== undefined) {
      return {
        status: "ok",
        data: { ...toSummary(paid, appointment.holdExpiresAt), created: false },
      };
    }

    return paymentNotRequired();
  }

  if (appointment.status !== "held") {
    return appointment.status === "expired" ? holdExpired(appointment, now) : notPayable();
  }

  const expiresMs =
    appointment.holdExpiresAt === null ? NaN : Date.parse(appointment.holdExpiresAt);

  if (Number.isNaN(expiresMs) || expiresMs <= now.getTime()) {
    return holdExpired(appointment, now);
  }

  const customer = await findCustomerById(appointment.customerId);

  if (customer.status === "error") {
    return internalError();
  }

  if (customer.data === null) {
    return internalError();
  }

  // An anonymous hold has not passed OTP yet; it can never start a payment.
  if (customer.data.mobile === "0000000000") {
    return {
      status: "error",
      error: serviceError(
        "BOOKING_NOT_CONFIRMABLE",
        "Verify your mobile number with the booking code first.",
        409,
      ),
    };
  }

  const decision = await decideForAppointment(appointment, customer.data, now);

  if (decision.status === "error") {
    return decision;
  }

  if (!decision.data.decision.requiresPayment) {
    return paymentNotRequired();
  }

  const initiated = await initiateForRow({
    appointment,
    customer: customer.data,
    decision: decision.data.decision,
    expiresAt: appointment.holdExpiresAt,
    now,
  });

  return initiated;
}

// ---------------------------------------------------------------------------
// Reads (never write a status)
// ---------------------------------------------------------------------------

/** GET /api/v1/payments/[id]: the stored status, authenticated like initiation. */
export async function getPaymentById(
  token: string,
  paymentId: string,
  now: Date = new Date(),
): Promise<ServiceResult<PaymentStatusView>> {
  const authorized = await authorizePayment(token, paymentId, now);

  if (authorized.status === "error") {
    return authorized;
  }

  const { payment, appointment } = authorized.data;

  return { status: "ok", data: toStatusView(payment, appointment.holdExpiresAt) };
}

/**
 * POST /api/v1/payments/[id]/callback-check: asks the provider what it thinks
 * of the payment and returns it. Deliberately writes nothing - not the payment
 * status, not even the raw provider status - so it can never be a back door to
 * "paid". The verified webhook is the only writer.
 */
export async function checkPaymentCallback(
  token: string,
  paymentId: string,
  now: Date = new Date(),
): Promise<ServiceResult<ProviderPaymentView>> {
  const authorized = await authorizePayment(token, paymentId, now);

  if (authorized.status === "error") {
    return authorized;
  }

  const { payment } = authorized.data;
  const provider = paymentProvider();

  if (provider.status === "error") {
    return provider;
  }

  const providerPaymentId = payment.providerPaymentId ?? undefined;
  const providerOrderId = payment.providerOrderId ?? undefined;
  const providerLinkId = payment.providerLinkId ?? undefined;

  if (
    providerPaymentId === undefined &&
    providerOrderId === undefined &&
    providerLinkId === undefined
  ) {
    return {
      status: "error",
      error: serviceError(
        "PAYMENT_FAILED",
        "This payment has no provider reference. Please call the shop.",
        409,
      ),
    };
  }

  let status;

  try {
    status = await provider.data.getPaymentStatus({
      ...(providerPaymentId === undefined ? {} : { providerPaymentId }),
      ...(providerOrderId === undefined ? {} : { providerOrderId }),
      ...(providerLinkId === undefined ? {} : { providerLinkId }),
    });
  } catch (error) {
    return providerFailure(error);
  }

  return {
    status: "ok",
    data: {
      paymentId: payment.id,
      status: status.status,
      providerStatus: status.providerStatus,
      amountPaise: status.amountPaise,
      amountRefundedPaise: status.amountRefundedPaise,
      ...(status.method === undefined ? {} : { method: status.method }),
      ...(status.capturedAt === undefined ? {} : { capturedAt: status.capturedAt }),
      confirmed: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Receipts (T4)
// ---------------------------------------------------------------------------

/**
 * Builds the payment receipt of one appointment from stored data only.
 *
 * The service lines, the price snapshot, the payments and their refunds all
 * come from the database; nothing is taken from the client. The pure rules
 * (totals, GST note, printable page) live in lib/domain/receipt.ts. A
 * cancelled appointment is shown with a cancellation discount, so a refunded
 * deposit never leaves a phantom balance.
 */
export async function buildReceiptForPayment(
  paymentId: string,
  now: Date = new Date(),
): Promise<ServiceResult<Receipt>> {
  const payment = await findPaymentById(paymentId);

  if (payment.status === "error") {
    return internalError();
  }

  if (payment.data === null || payment.data.appointmentId === null) {
    return paymentNotFound();
  }

  const appointmentId = payment.data.appointmentId;
  const appointment = await findAppointmentById(appointmentId);

  if (appointment.status === "error") {
    return internalError();
  }

  if (appointment.data === null) {
    return bookingNotFound();
  }

  const [services, staffName, payments, settings] = await Promise.all([
    listAppointmentServices(appointmentId),
    findStaffName(appointment.data.staffId),
    listPaymentsByAppointment(appointmentId),
    getBookingSettings(),
  ]);

  if (services.status === "error" || staffName.status === "error" || payments.status === "error") {
    return internalError();
  }

  const refunds: RefundRecord[] = [];

  for (const row of payments.data) {
    const rows = await listRefundsByPayment(row.id);

    if (rows.status === "error") {
      return internalError();
    }

    refunds.push(...rows.data);
  }

  return {
    status: "ok",
    data: buildReceipt({
      receiptNumber: receiptNumberFor(payment.data.id),
      issuedAt: now,
      timeZone: settings.status === "ok" ? settings.data.timeZone : SETTINGS_DEFAULTS.timeZone,
      shop: { name: shop.name, address: shop.address, phone: shop.phoneDisplay },
      appointment: {
        id: appointment.data.id,
        status: appointment.data.status,
        startsAt: appointment.data.startsAt,
        staffName: staffName.data,
        pricePaise: appointment.data.pricePaise,
        services: services.data.map((line) => ({
          name: line.serviceName,
          pricePaise: line.pricePaise,
          quantity: line.quantity,
        })),
      },
      payments: payments.data.map((row) => ({
        id: row.id,
        purpose: row.purpose,
        status: row.status,
        amountPaise: row.amountPaise,
        method: row.method,
        createdAt: row.createdAt,
      })),
      refunds: refunds.map((row) => ({
        id: row.id,
        paymentId: row.paymentId,
        amountPaise: row.amountPaise,
        status: row.status,
        createdAt: row.createdAt,
        processedAt: row.processedAt,
      })),
    }),
  };
}

/**
 * GET /api/v1/payments/[id]/receipt: the receipt of one payment, authenticated
 * by its appointment's manage token or the owning customer's session - the
 * same ownership check as every other payment read.
 */
export async function getPaymentReceipt(
  token: string,
  paymentId: string,
  now: Date = new Date(),
): Promise<ServiceResult<Receipt>> {
  const authorized = await authorizePayment(token, paymentId, now);

  if (authorized.status === "error") {
    return authorized;
  }

  return buildReceiptForPayment(paymentId, now);
}

// ---------------------------------------------------------------------------
// Settlement (webhook only - T3)
// ---------------------------------------------------------------------------

export interface PaymentSettlementInput {
  paymentId: string;
  /** The provider payment id from the verified webhook. */
  providerPaymentId: string;
  providerStatus?: string;
  now: Date;
}

export type PaymentSettlementOutcome =
  | "confirmed"
  | "already_settled"
  | "refunded"
  | "refund_pending"
  | "ignored"
  | "failed";

export interface PaymentSettlementResult {
  outcome: PaymentSettlementOutcome;
  paymentId: string;
  appointmentId: string | null;
  alternatives?: { startsAt: string; staffId: string }[];
  refundId?: string | null;
  /** Status of the refund that was attempted, when one was. */
  refundStatus?: RefundStatus;
  /** Amount of that refund, in paise. */
  refundAmountPaise?: number;
}

interface RefundOutcome {
  refundId: string | null;
  providerRefundId: string | null;
  status: RefundStatus;
  /** Amount this refund covers, in paise. */
  amountPaise: number;
  replayed: boolean;
}

/**
 * Applies a captured payment: confirms the appointment when the slot is still
 * ours, otherwise refunds and returns alternatives.
 *
 * Only the verified webhook may call this. The transition guard rejects a late
 * event that would undo a refund, and the exclusion constraint is the slot
 * re-check when the hold has lapsed.
 */
export async function settlePaymentSuccess(
  input: PaymentSettlementInput,
): Promise<PaymentSettlementResult> {
  const loaded = await findPaymentById(input.paymentId);

  if (loaded.status === "error" || loaded.data === null) {
    return { outcome: "failed", paymentId: input.paymentId, appointmentId: null };
  }

  const payment = loaded.data;
  const nowIso = input.now.toISOString();

  const transitioned = await transitionPaymentStatus({
    id: payment.id,
    to: "captured",
    nowIso,
    providerPaymentId: input.providerPaymentId,
    ...(input.providerStatus === undefined ? {} : { providerStatus: input.providerStatus }),
  });

  if (transitioned.status === "error") {
    return { outcome: "failed", paymentId: payment.id, appointmentId: payment.appointmentId };
  }

  if (transitioned.data === "invalid") {
    // A late or duplicate event for a refunded/terminal payment: harmless.
    return { outcome: "ignored", paymentId: payment.id, appointmentId: payment.appointmentId };
  }

  let settled = payment;

  if (transitioned.data === "conflict") {
    // Another writer moved the row first. Continue only when the money is
    // still held: that is the same event delivered twice, and the appointment
    // may still need its confirmation. A refunded payment must never confirm
    // one - its refund path already settled the appointment.
    const again = await findPaymentById(payment.id);

    if (again.status !== "ok" || again.data === null) {
      return { outcome: "failed", paymentId: payment.id, appointmentId: payment.appointmentId };
    }

    if (!CONFIRMABLE_PAYMENT_STATUSES.has(again.data.status)) {
      return { outcome: "ignored", paymentId: payment.id, appointmentId: payment.appointmentId };
    }

    settled = again.data;
  }

  if (payment.appointmentId === null) {
    return { outcome: "failed", paymentId: payment.id, appointmentId: null };
  }

  const loadedAppointment = await findAppointmentById(payment.appointmentId);

  if (loadedAppointment.status === "error" || loadedAppointment.data === null) {
    return { outcome: "failed", paymentId: payment.id, appointmentId: payment.appointmentId };
  }

  const appointment = loadedAppointment.data;

  if (appointment.status === "confirmed") {
    return {
      outcome: "already_settled",
      paymentId: payment.id,
      appointmentId: appointment.id,
    };
  }

  if (appointment.status === "held") {
    // The exclusion constraint re-checks the slot in this update: if the hold
    // lapsed and someone else took the chair, it fails with 23P01.
    const confirmed = await confirmAppointmentAfterPayment(appointment.id, appointment.customerId);

    if (confirmed.status === "ok" && confirmed.data === "ok") {
      return { outcome: "confirmed", paymentId: payment.id, appointmentId: appointment.id };
    }

    if (confirmed.status === "ok" && confirmed.data === "not_found") {
      // A concurrent request changed the row. Confirmed is still a success.
      const again = await findAppointmentById(appointment.id);

      if (again.status === "ok" && again.data?.status === "confirmed") {
        return {
          outcome: "already_settled",
          paymentId: payment.id,
          appointmentId: appointment.id,
        };
      }
    }
  }

  // The slot is gone (expired hold taken by someone else, cancelled, ...):
  // refund automatically and offer other times (docs/SPEC.md §6).
  return refundAndOfferAlternatives(
    settled,
    appointment,
    input.now,
    "slot_taken_after_payment",
  );
}

async function refundAndOfferAlternatives(
  payment: PaymentRecord,
  appointment: AppointmentRecord,
  now: Date,
  reason: string,
): Promise<PaymentSettlementResult> {
  const alternatives = await alternativesForAppointment(appointment, now);
  const refunded = await refundPayment(payment, reason, now);

  if (refunded.status === "error" || refunded.data.status !== "processed") {
    return {
      outcome: "refund_pending",
      paymentId: payment.id,
      appointmentId: appointment.id,
      alternatives,
      ...(refunded.status === "ok"
        ? {
            refundId: refunded.data.refundId,
            refundStatus: refunded.data.status,
            refundAmountPaise: refunded.data.amountPaise,
          }
        : {}),
    };
  }

  return {
    outcome: "refunded",
    paymentId: payment.id,
    appointmentId: appointment.id,
    alternatives,
    refundId: refunded.data.refundId,
    refundStatus: refunded.data.status,
    refundAmountPaise: refunded.data.amountPaise,
  };
}

/** Money already promised to refunds: processed or still pending. */
function committedRefundPaise(refunds: readonly RefundRecord[]): number {
  return refunds.reduce(
    (sum, row) => sum + (row.status === "failed" ? 0 : Math.max(0, row.amountPaise)),
    0,
  );
}

/** Money the provider has actually returned. */
function processedRefundPaise(refunds: readonly RefundRecord[]): number {
  return refunds.reduce(
    (sum, row) => sum + (row.status === "processed" ? Math.max(0, row.amountPaise) : 0),
    0,
  );
}

/**
 * The next free refund key for a payment. The first refund uses the documented
 * `refund:<payment id>`; a later one (after an earlier partial refund) gets
 * `:r2`, `:r3`, ... Deterministic for the rows read, so a retry computes the
 * same key and the unique column stops a double refund.
 */
function nextRefundKey(paymentId: string, refunds: readonly RefundRecord[]): string {
  const base = `refund:${paymentId}`;
  const used = new Set(refunds.map((row) => row.idempotencyKey));

  if (!used.has(base)) {
    return base;
  }

  let attempt = 2;

  while (used.has(`${base}:r${attempt}`)) {
    attempt += 1;
  }

  return `${base}:r${attempt}`;
}

/**
 * Advances the payment to refunded or partially_refunded after money moved.
 * The guarded writer makes a stale or duplicate move a no-op, never a
 * regression.
 */
async function syncRefundedStatus(
  payment: PaymentRecord,
  processedPaise: number,
  now: Date,
): Promise<ServiceResult<true>> {
  if (processedPaise <= 0) {
    return { status: "ok", data: true };
  }

  const target: PaymentStatus =
    processedPaise >= payment.amountPaise ? "refunded" : "partially_refunded";
  const transitioned = await transitionPaymentStatus({
    id: payment.id,
    to: target,
    nowIso: now.toISOString(),
    providerStatus: "refunded",
  });

  return transitioned.status === "error" ? refundFailed() : { status: "ok", data: true };
}

/**
 * Refunds a payment idempotently and durably.
 *
 * The intent is stored before the money moves: a `pending` refund row with a
 * deterministic idempotency key exists before the provider is called. If the
 * provider times out, that row is the intent - the next attempt (webhook
 * retry, cancel replay or reconciliation) finds it and retries with the same
 * key, which the provider de-duplicates. A provider failure after the row
 * exists is therefore reported as `pending`, not as a lost refund.
 *
 * Already committed money (processed or pending refunds) is never refunded
 * twice: a payment with an earlier partial refund only gets the remainder.
 */
async function refundPayment(
  payment: PaymentRecord,
  reason: string,
  now: Date,
): Promise<ServiceResult<RefundOutcome>> {
  const rows = await listRefundsByPayment(payment.id);

  if (rows.status === "error") {
    return refundFailed();
  }

  const refunds = rows.data;
  const processed = processedRefundPaise(refunds);
  const remaining = Math.max(0, payment.amountPaise - committedRefundPaise(refunds));
  const pending = refunds.find((row) => row.status === "pending");

  if (pending === undefined && remaining === 0) {
    // Everything was refunded already: only finish a missed status update.
    const synced = await syncRefundedStatus(payment, processed, now);

    if (synced.status === "error") {
      return synced;
    }

    const last = refunds[0];

    return {
      status: "ok",
      data: {
        refundId: last?.id ?? null,
        providerRefundId: last?.providerRefundId ?? null,
        status: last?.status ?? "processed",
        amountPaise: last?.amountPaise ?? 0,
        replayed: true,
      },
    };
  }

  let refund = pending;
  let replayed = true;

  if (refund === undefined) {
    const inserted = await insertRefund({
      paymentId: payment.id,
      amountPaise: remaining,
      reason,
      status: "pending",
      idempotencyKey: nextRefundKey(payment.id, refunds),
    });

    if (inserted.status === "error") {
      return refundFailed();
    }

    refund = inserted.data.refund;
    replayed = !inserted.data.inserted;
  }

  const amount = Math.min(refund.amountPaise, Math.max(0, payment.amountPaise - processed));

  if (amount <= 0) {
    const synced = await syncRefundedStatus(payment, processed, now);

    return synced.status === "error"
      ? synced
      : {
          status: "ok",
          data: {
            refundId: refund.id,
            providerRefundId: refund.providerRefundId,
            status: refund.status,
            amountPaise: refund.amountPaise,
            replayed,
          },
        };
  }

  const provider = paymentProvider();

  if (provider.status === "error") {
    // The intent row exists; retry when the provider is configured again.
    return pendingOutcome(refund, amount, replayed);
  }

  let providerPaymentId = payment.providerPaymentId;

  if (providerPaymentId === null) {
    // The webhook normally carries it; fall back to the provider's view.
    if (payment.providerLinkId === null && payment.providerOrderId === null) {
      return pendingOutcome(refund, amount, replayed);
    }

    try {
      const status = await provider.data.getPaymentStatus({
        ...(payment.providerLinkId === null ? {} : { providerLinkId: payment.providerLinkId }),
        ...(payment.providerOrderId === null ? {} : { providerOrderId: payment.providerOrderId }),
      });

      providerPaymentId = status.providerPaymentId ?? null;
    } catch {
      return pendingOutcome(refund, amount, replayed);
    }
  }

  if (providerPaymentId === null) {
    return pendingOutcome(refund, amount, replayed);
  }

  let result;

  try {
    result = await provider.data.refund({
      providerPaymentId,
      amountPaise: amount,
      idempotencyKey: refund.idempotencyKey,
      reason,
    });
  } catch {
    // Keep the pending row: retrying with the same key is safe.
    return pendingOutcome(refund, amount, replayed);
  }

  const updated = await updateRefundStatus(refund.id, {
    status: result.status,
    providerRefundId: result.providerRefundId,
    fromStatus: "pending",
    ...(result.status === "processed" ? { processedAt: now.toISOString() } : {}),
  });

  if (updated.status === "error") {
    return refundFailed();
  }

  if (result.status === "processed" && updated.data) {
    const synced = await syncRefundedStatus(payment, processed + amount, now);

    if (synced.status === "error") {
      return synced;
    }
  }

  return {
    status: "ok",
    data: {
      refundId: refund.id,
      providerRefundId: result.providerRefundId,
      status: result.status,
      amountPaise: amount,
      replayed,
    },
  };
}

/** The stored intent could not be completed yet; the same key retries it. */
function pendingOutcome(
  refund: RefundRecord,
  amountPaise: number,
  replayed: boolean,
): ServiceResult<RefundOutcome> {
  return {
    status: "ok",
    data: {
      refundId: refund.id,
      providerRefundId: refund.providerRefundId,
      status: "pending",
      amountPaise,
      replayed,
    },
  };
}

export interface CancellationRefundInput {
  appointmentId: string;
  /** The appointment start, an ISO instant. */
  startsAt: string;
  freeCancelHours: number;
  now: Date;
}

export type CancellationRefundStatus = "none" | "pending" | "processed" | "failed";

export interface CancellationRefundSummary {
  status: CancellationRefundStatus;
  /** Amount this attempt refunded or kept in flight, in paise. */
  amountPaise: number;
  refundIds: string[];
  /** decideRefund's reason (nothing_paid, free_cancel_window, ...). */
  reason: RefundReason;
}

/**
 * Refunds the captured money of a cancelled appointment.
 *
 * Called after the cancel was persisted, in both cancel flows. Every paid
 * payment of the appointment is refunded only when `decideRefund` says the
 * cancellation is inside the free window (SPEC §6, docs/SHOP.md "Full refund
 * if cancelled 2 hours before"); a late cancellation refunds nothing. A
 * pending refund is completed even after the window closed, because the money
 * was promised while it was open.
 *
 * The refund itself is idempotent (see `refundPayment`), so a repeated cancel
 * request can finish a pending refund but never starts a second one. A
 * provider failure is reported as `pending`, not as an error: the intent row
 * is stored and retried.
 */
export async function refundForCancellation(
  input: CancellationRefundInput,
): Promise<ServiceResult<CancellationRefundSummary>> {
  const payments = await listPaymentsByAppointment(input.appointmentId);

  if (payments.status === "error") {
    return internalError();
  }

  const summary: CancellationRefundSummary = {
    status: "none",
    amountPaise: 0,
    refundIds: [],
    reason: "nothing_paid",
  };
  const statuses: CancellationRefundStatus[] = [];

  for (const payment of payments.data) {
    if (!isPaidStatus(payment.status)) {
      continue;
    }

    const rows = await listRefundsByPayment(payment.id);

    if (rows.status === "error") {
      return withRefundContext(internalError(), payment);
    }

    const decision = decideRefund({
      startsAt: input.startsAt,
      now: input.now,
      paidPaise: payment.amountPaise,
      alreadyRefundedPaise: committedRefundPaise(rows.data),
      freeCancelHours: input.freeCancelHours,
    });
    const pending = rows.data.find((row) => row.status === "pending");

    if (!decision.eligible && pending === undefined) {
      // Nothing left to refund. Still finish a payment-status update a
      // crashed earlier attempt may have missed, and report what exists.
      const processed = processedRefundPaise(rows.data);

      if (processed > 0) {
        const synced = await syncRefundedStatus(payment, processed, input.now);

        if (synced.status === "error") {
          return withRefundContext(synced, payment);
        }

        statuses.push("processed");
        summary.amountPaise += processed;
        summary.refundIds.push(
          ...rows.data.filter((row) => row.status === "processed").map((row) => row.id),
        );
      }

      if (summary.status === "none") {
        summary.reason = decision.reason;
      }

      continue;
    }

    summary.reason = decision.reason;

    const refunded = await refundPayment(payment, "customer_cancelled", input.now);

    if (refunded.status === "error") {
      return withRefundContext(refunded, payment);
    }

    statuses.push(refunded.data.status);
    summary.amountPaise += refunded.data.amountPaise;

    if (refunded.data.refundId !== null) {
      summary.refundIds.push(refunded.data.refundId);
    }
  }

  if (statuses.includes("pending")) {
    summary.status = "pending";
  } else if (statuses.includes("failed")) {
    summary.status = "failed";
  } else if (statuses.includes("processed")) {
    summary.status = "processed";
  }

  return { status: "ok", data: summary };
}

/**
 * Attaches the payment and appointment ids to a refund error, so the caller
 * (the cancel flow) can audit exactly what failed. A pending intent row is
 * already stored by then when the failure came after it; the same idempotency
 * key retries it.
 */
function withRefundContext<T>(
  result: ServiceResult<T>,
  payment: PaymentRecord,
): ServiceResult<T> {
  if (result.status === "ok") {
    return result;
  }

  return {
    status: "error",
    error: {
      ...result.error,
      details: { appointmentId: payment.appointmentId, paymentId: payment.id },
    },
  };
}

// ---------------------------------------------------------------------------
// Authorisation (manage token or customer session)
// ---------------------------------------------------------------------------

interface AuthorizedAppointment {
  appointment: AppointmentRecord;
  actorRole: "manage_token" | "customer_session";
}

async function authorizeAppointment(
  token: string,
  appointmentId: string,
  now: Date,
): Promise<ServiceResult<AuthorizedAppointment>> {
  if (!isUuid(appointmentId)) {
    return validationError("The appointment id must be a uuid.");
  }

  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return unauthorized();
  }

  const loaded = await findAppointmentById(appointmentId);

  if (loaded.status === "error") {
    return internalError();
  }

  if (loaded.data === null) {
    return bookingNotFound();
  }

  if (verifyManageToken(token, loaded.data.manageTokenHash)) {
    return { status: "ok", data: { appointment: loaded.data, actorRole: "manage_token" } };
  }

  const session = await requireSession(token, now);

  if (session.status === "error") {
    // A wrong token is answered exactly like an unknown appointment.
    return session.error.code === "INTERNAL_ERROR" ? session : bookingNotFound();
  }

  if (loaded.data.customerId !== session.data.customer.id) {
    return bookingNotFound();
  }

  return { status: "ok", data: { appointment: loaded.data, actorRole: "customer_session" } };
}

async function authorizePayment(
  token: string,
  paymentId: string,
  now: Date,
): Promise<ServiceResult<{ payment: PaymentRecord; appointment: AppointmentRecord }>> {
  if (!isUuid(paymentId)) {
    return validationError("The payment id must be a uuid.");
  }

  const payment = await findPaymentById(paymentId);

  if (payment.status === "error") {
    return internalError();
  }

  if (payment.data === null || payment.data.appointmentId === null) {
    return paymentNotFound();
  }

  const authorized = await authorizeAppointment(token, payment.data.appointmentId, now);

  if (authorized.status === "error") {
    return authorized.error.code === "BOOKING_NOT_FOUND" ? paymentNotFound() : authorized;
  }

  return {
    status: "ok",
    data: { payment: payment.data, appointment: authorized.data.appointment },
  };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function validationError(message: string) {
  return {
    status: "error" as const,
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

function unauthorized() {
  return {
    status: "error" as const,
    error: serviceError("UNAUTHORIZED", "A manage token or session is required.", 401),
  };
}

function bookingNotFound() {
  return {
    status: "error" as const,
    error: serviceError("BOOKING_NOT_FOUND", "This booking link is invalid.", 404),
  };
}

function paymentNotFound() {
  return {
    status: "error" as const,
    error: serviceError("PAYMENT_NOT_FOUND", "This payment link is invalid.", 404),
  };
}

function paymentNotRequired() {
  return {
    status: "error" as const,
    error: serviceError(
      "PAYMENT_NOT_REQUIRED",
      "No payment is due for this booking. You can pay at the shop.",
      409,
    ),
  };
}

function notPayable() {
  return {
    status: "error" as const,
    error: serviceError(
      "BOOKING_NOT_CONFIRMABLE",
      "This booking can no longer be paid online.",
      409,
    ),
  };
}

async function holdExpired(
  appointment: AppointmentRecord,
  now: Date,
): Promise<ServiceResult<never>> {
  const alternatives = await alternativesForAppointment(appointment, now);

  return {
    status: "error" as const,
    error: serviceError("HOLD_EXPIRED", "That hold has expired. Here are the latest times.", 409, {
      alternatives,
    }),
  };
}

function refundFailed() {
  return {
    status: "error" as const,
    error: serviceError(
      "PAYMENT_UNAVAILABLE",
      "The refund could not be completed yet; it will be retried.",
      503,
    ),
  };
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
