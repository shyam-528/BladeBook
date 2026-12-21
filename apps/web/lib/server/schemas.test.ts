import { describe, expect, it } from "vitest";
import type { ZodError } from "zod";
import {
  availabilityQuerySchema,
  createHoldSchema,
  joinQueueSchema,
  joinWaitlistSchema,
  otpRequestSchema,
  sessionRequestSchema,
  updatePreferencesSchema,
  zodFieldErrors,
} from "./schemas";

const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const SERVICE_ID = "d0000000-0000-4000-8000-000000000021";
const STARTS_AT = "2026-12-14T04:30:00.000Z";

/** The flat `field -> message` map the route puts in `error.details`. */
function fieldErrors(result: { success: boolean; error?: ZodError }): Record<string, string> {
  if (result.success || result.error === undefined) {
    throw new Error("expected a validation failure");
  }

  return zodFieldErrors(result.error);
}

describe("otpRequestSchema", () => {
  it("keeps the old call shape: purpose is optional and normalises the mobile", () => {
    const parsed = otpRequestSchema.parse({ mobile: "98765 43210" });

    expect(parsed).toEqual({ mobile: "+919876543210" });
    expect(parsed).not.toHaveProperty("purpose");
  });

  it("accepts booking and session purposes", () => {
    expect(otpRequestSchema.parse({ mobile: "9876543210", purpose: "booking" }).purpose).toBe(
      "booking",
    );
    expect(otpRequestSchema.parse({ mobile: "9876543210", purpose: "session" }).purpose).toBe(
      "session",
    );
  });

  it("rejects any other purpose and a bad mobile", () => {
    const purpose = otpRequestSchema.safeParse({ mobile: "9876543210", purpose: "admin" });
    const mobile = otpRequestSchema.safeParse({ mobile: "12345" });

    expect(purpose.success).toBe(false);
    expect(mobile.success).toBe(false);
  });

  it("strips unknown client fields", () => {
    expect(otpRequestSchema.parse({ mobile: "9876543210", isAdmin: true })).toEqual({
      mobile: "+919876543210",
    });
  });
});

describe("availabilityQuerySchema", () => {
  it("expands a single date into an inclusive range", () => {
    expect(availabilityQuerySchema.parse({ service: "haircut", date: "2026-12-14" })).toEqual({
      service: "haircut",
      from: "2026-12-14",
      to: "2026-12-14",
    });
  });

  it("accepts a from/to range and an optional staff uuid", () => {
    expect(
      availabilityQuerySchema.parse({
        service: "haircut",
        from: "2026-12-14",
        to: "2026-12-20",
        staff: STAFF_ID,
      }),
    ).toEqual({
      service: "haircut",
      from: "2026-12-14",
      to: "2026-12-20",
      staffId: STAFF_ID,
    });
  });

  it("requires a service", () => {
    expect(fieldErrors(availabilityQuerySchema.safeParse({ date: "2026-12-14" }))).toEqual({
      service: "service is required",
    });
  });

  it("requires either date or both from and to", () => {
    expect(fieldErrors(availabilityQuerySchema.safeParse({ service: "haircut" }))).toEqual({
      date: "provide date, or both from and to",
    });
    expect(
      fieldErrors(availabilityQuerySchema.safeParse({ service: "haircut", from: "2026-12-14" })),
    ).toEqual({ date: "provide date, or both from and to" });
  });

  it("rejects date together with from or to", () => {
    expect(
      fieldErrors(
        availabilityQuerySchema.safeParse({
          service: "haircut",
          date: "2026-12-14",
          to: "2026-12-20",
        }),
      ),
    ).toEqual({ date: "use either date, or from and to" });
  });

  it("rejects an impossible or empty date rather than querying nothing", () => {
    expect(
      fieldErrors(availabilityQuerySchema.safeParse({ service: "haircut", date: "2026-02-30" })),
    ).toEqual({
      from: "from must be a real date, YYYY-MM-DD",
      to: "to must be a real date, YYYY-MM-DD",
    });
    expect(
      fieldErrors(availabilityQuerySchema.safeParse({ service: "haircut", date: "" })),
    ).toEqual({
      from: "from must be a real date, YYYY-MM-DD",
      to: "to must be a real date, YYYY-MM-DD",
    });
  });

  it("rejects a backwards range", () => {
    expect(
      fieldErrors(
        availabilityQuerySchema.safeParse({
          service: "haircut",
          from: "2026-12-20",
          to: "2026-12-14",
        }),
      ),
    ).toEqual({ to: "to must not be before from" });
  });

  it("caps the range at 31 days", () => {
    expect(
      fieldErrors(
        availabilityQuerySchema.safeParse({
          service: "haircut",
          from: "2026-12-01",
          to: "2027-01-05",
        }),
      ),
    ).toEqual({ to: "the range must be at most 31 days" });

    expect(
      availabilityQuerySchema.safeParse({
        service: "haircut",
        from: "2026-12-01",
        to: "2026-12-31",
      }).success,
    ).toBe(true);
  });

  it("rejects a malformed staff id but treats an empty one as absent", () => {
    expect(
      fieldErrors(
        availabilityQuerySchema.safeParse({
          service: "haircut",
          date: "2026-12-14",
          staff: "nope",
        }),
      ),
    ).toEqual({ staff: "staff must be a uuid" });

    const parsed = availabilityQuerySchema.parse({
      service: "haircut",
      date: "2026-12-14",
      staff: "",
    });

    expect(parsed).not.toHaveProperty("staffId");
  });
});

describe("createHoldSchema", () => {
  it("only reads the four booking fields and ignores client price/duration", () => {
    const parsed = createHoldSchema.parse({
      serviceId: SERVICE_ID,
      startsAt: STARTS_AT,
      pricePaise: 1,
      durationMinutes: 1,
      status: "confirmed",
    });

    expect(parsed).toEqual({ serviceId: SERVICE_ID, startsAt: STARTS_AT, anyBarber: true });
  });

  it("keeps an explicit staff choice", () => {
    expect(
      createHoldSchema.parse({ serviceId: SERVICE_ID, startsAt: STARTS_AT, staffId: STAFF_ID }),
    ).toEqual({ serviceId: SERVICE_ID, startsAt: STARTS_AT, staffId: STAFF_ID });
  });

  it("rejects a missing service or start", () => {
    expect(fieldErrors(createHoldSchema.safeParse({ startsAt: STARTS_AT }))).toEqual({
      serviceId: "serviceId is required",
    });
    expect(fieldErrors(createHoldSchema.safeParse({ serviceId: SERVICE_ID }))).toEqual({
      startsAt: "startsAt is required",
    });
  });

  it("requires an ISO instant with an explicit offset", () => {
    expect(
      fieldErrors(
        createHoldSchema.safeParse({ serviceId: SERVICE_ID, startsAt: "2026-12-14 10:00" }),
      ),
    ).toEqual({ startsAt: "startsAt must be an ISO instant with an offset" });
  });

  it("rejects staffId and anyBarber together", () => {
    expect(
      fieldErrors(
        createHoldSchema.safeParse({
          serviceId: SERVICE_ID,
          startsAt: STARTS_AT,
          staffId: STAFF_ID,
          anyBarber: true,
        }),
      ),
    ).toEqual({ anyBarber: "use either staffId or anyBarber, not both" });
  });

  it("rejects anyBarber false without a staffId", () => {
    expect(
      fieldErrors(
        createHoldSchema.safeParse({
          serviceId: SERVICE_ID,
          startsAt: STARTS_AT,
          anyBarber: false,
        }),
      ),
    ).toEqual({ anyBarber: "anyBarber false needs a staffId" });
  });

  it("rejects a malformed staff id", () => {
    expect(
      fieldErrors(
        createHoldSchema.safeParse({
          serviceId: SERVICE_ID,
          startsAt: STARTS_AT,
          staffId: "nope",
        }),
      ),
    ).toEqual({ staffId: "staffId must be a uuid" });
  });
});

describe("sessionRequestSchema", () => {
  it("normalises the mobile and accepts a six-digit code", () => {
    expect(sessionRequestSchema.parse({ mobile: "98765 43210", otpCode: "123456" })).toEqual({
      mobile: "+919876543210",
      otpCode: "123456",
    });
  });

  it("rejects anything that is not six digits", () => {
    for (const otpCode of ["12345", "1234567", "abcdef", " 12345 "]) {
      expect(sessionRequestSchema.safeParse({ mobile: "9876543210", otpCode }).success).toBe(false);
    }
  });

  it("strips a purpose sent by a client: the session route ignores it", () => {
    expect(
      sessionRequestSchema.parse({ mobile: "9876543210", otpCode: "123456", purpose: "session" }),
    ).toEqual({ mobile: "+919876543210", otpCode: "123456" });
  });
});

describe("updatePreferencesSchema", () => {
  it("accepts a name, one consent or both", () => {
    expect(updatePreferencesSchema.parse({ fullName: " Asha Rao " })).toEqual({
      fullName: "Asha Rao",
    });
    expect(updatePreferencesSchema.parse({ consents: { bookingMessages: true } })).toEqual({
      consents: { bookingMessages: true },
    });
    expect(
      updatePreferencesSchema.parse({
        fullName: "Asha Rao",
        consents: { bookingMessages: true, marketingMessages: false },
      }),
    ).toEqual({
      fullName: "Asha Rao",
      consents: { bookingMessages: true, marketingMessages: false },
    });
  });

  it("rejects an empty change", () => {
    expect(fieldErrors(updatePreferencesSchema.safeParse({}))).toEqual({
      _root: "Choose a name or a message preference to update.",
    });
    expect(updatePreferencesSchema.safeParse({ consents: {} }).success).toBe(false);
  });

  it("rejects a blank or overlong name", () => {
    expect(updatePreferencesSchema.safeParse({ fullName: "   " }).success).toBe(false);
    expect(updatePreferencesSchema.safeParse({ fullName: "a".repeat(121) }).success).toBe(false);
  });

  it("rejects a non-boolean consent and strips unknown consents", () => {
    expect(
      updatePreferencesSchema.safeParse({ consents: { marketingMessages: "yes" } }).success,
    ).toBe(false);
    expect(updatePreferencesSchema.safeParse({ consents: { sms: true } }).success).toBe(false);
  });
});

describe("queue and waitlist consent", () => {
  const queueBody = { service: "haircut", mobile: "9876543210" };
  const waitlistBody = {
    service: "haircut",
    mobile: "9876543210",
    desiredFrom: "2026-12-15T09:00:00.000+05:30",
    desiredTo: "2026-12-15T18:00:00.000+05:30",
  };

  it("accepts an explicit true, an explicit false, and an absent consent", () => {
    expect(joinQueueSchema.parse({ ...queueBody, consentBookingMessages: true })).toMatchObject({
      consentBookingMessages: true,
    });
    expect(joinQueueSchema.parse({ ...queueBody, consentBookingMessages: false })).toMatchObject({
      consentBookingMessages: false,
    });
    expect(joinQueueSchema.parse(queueBody)).not.toHaveProperty("consentBookingMessages");

    expect(
      joinWaitlistSchema.parse({ ...waitlistBody, consentBookingMessages: true }),
    ).toMatchObject({ consentBookingMessages: true });
    expect(joinWaitlistSchema.parse(waitlistBody)).not.toHaveProperty("consentBookingMessages");
  });

  it("rejects a non-boolean consent on both joins", () => {
    expect(
      joinQueueSchema.safeParse({ ...queueBody, consentBookingMessages: "yes" }).success,
    ).toBe(false);
    expect(
      joinWaitlistSchema.safeParse({ ...waitlistBody, consentBookingMessages: 1 }).success,
    ).toBe(false);
  });
});

describe("zodFieldErrors", () => {
  it("keeps the first message per field and joins nested paths", () => {
    const result = createHoldSchema.safeParse({
      serviceId: SERVICE_ID,
      startsAt: "not-an-instant",
      staffId: "nope",
    });

    expect(fieldErrors(result)).toEqual({
      startsAt: "startsAt must be an ISO instant with an offset",
      staffId: "staffId must be a uuid",
    });
  });

  it("uses _root for an object-level issue", () => {
    const result = updatePreferencesSchema.safeParse({});

    expect(fieldErrors(result)).toHaveProperty("_root");
  });
});
