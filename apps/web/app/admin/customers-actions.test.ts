import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const customersService = vi.hoisted(() => ({
  revealCustomerMobile: vi.fn(),
  saveCustomerNotes: vi.fn(),
}));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-customers", () => customersService);
vi.mock("next/cache", () => cache);

import { initialCustomerActionState } from "./customers-action-state";
import { revealCustomerMobileAction, saveCustomerNoteAction } from "./customers-actions";

const ACTOR = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };
const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  customersService.revealCustomerMobile.mockResolvedValue({
    status: "ok",
    data: { mobile: "+919876543210" },
  });
  customersService.saveCustomerNotes.mockResolvedValue({
    status: "ok",
    data: { notes: "Low fade" },
  });
});

describe("revealCustomerMobileAction", () => {
  it("guards first and returns the number in the success state", async () => {
    const state = await revealCustomerMobileAction(
      initialCustomerActionState,
      form({ customerId: CUSTOMER_ID }),
    );

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("customers");
    expect(customersService.revealCustomerMobile).toHaveBeenCalledWith(ACTOR, CUSTOMER_ID);
    expect(state).toEqual({
      outcome: "success",
      code: "mobileRevealed",
      revealedMobile: "+919876543210",
    });
  });

  it("rejects a malformed id before the service", async () => {
    const state = await revealCustomerMobileAction(
      initialCustomerActionState,
      form({ customerId: "nope" }),
    );

    expect(state.outcome).toBe("error");
    expect(state.code).toBe("validation");
    expect(state.fieldErrors?.customerId).toBeTruthy();
    expect(customersService.revealCustomerMobile).not.toHaveBeenCalled();
  });

  it("maps a forbidden service result without a number", async () => {
    customersService.revealCustomerMobile.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    const state = await revealCustomerMobileAction(
      initialCustomerActionState,
      form({ customerId: CUSTOMER_ID }),
    );

    expect(state).toEqual({ outcome: "error", code: "forbidden" });
  });
});

describe("saveCustomerNoteAction", () => {
  it("parses, saves and revalidates the list and the detail", async () => {
    const state = await saveCustomerNoteAction(
      initialCustomerActionState,
      form({ customerId: CUSTOMER_ID, notes: "  Low fade  " }),
    );

    expect(customersService.saveCustomerNotes).toHaveBeenCalledWith(ACTOR, {
      customerId: CUSTOMER_ID,
      notes: "Low fade",
    });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/admin/customers");
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/admin/customers/${CUSTOMER_ID}`);
    expect(state).toEqual({ outcome: "success", code: "noteSaved" });
  });

  it("turns an empty note into null", async () => {
    await saveCustomerNoteAction(
      initialCustomerActionState,
      form({ customerId: CUSTOMER_ID, notes: "   " }),
    );

    expect(customersService.saveCustomerNotes).toHaveBeenCalledWith(ACTOR, {
      customerId: CUSTOMER_ID,
      notes: null,
    });
  });

  it("returns a field error for an over-long note without calling the service", async () => {
    const state = await saveCustomerNoteAction(
      initialCustomerActionState,
      form({ customerId: CUSTOMER_ID, notes: "x".repeat(2001) }),
    );

    expect(state.outcome).toBe("error");
    expect(state.code).toBe("validation");
    expect(state.fieldErrors?.notes).toBeTruthy();
    expect(customersService.saveCustomerNotes).not.toHaveBeenCalled();
  });

  it("maps a forbidden service result", async () => {
    customersService.saveCustomerNotes.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    const state = await saveCustomerNoteAction(
      initialCustomerActionState,
      form({ customerId: CUSTOMER_ID, notes: "Low fade" }),
    );

    expect(state).toEqual({ outcome: "error", code: "forbidden" });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });
});
