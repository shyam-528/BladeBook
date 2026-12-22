import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const moneyService = vi.hoisted(() => ({ createExpense: vi.fn() }));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-money", () => moneyService);
vi.mock("next/cache", () => cache);

import { initialMoneyActionState } from "./money-action-state";
import { createExpenseAction } from "./money-actions";

const ACTOR = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

const VALID = {
  spentOn: "2026-12-22",
  category: "  Supplies  ",
  amountRupees: "1250.50",
  note: "  Clippers  ",
};

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  moneyService.createExpense.mockResolvedValue({ status: "ok", data: { id: "e1" } });
});

describe("createExpenseAction", () => {
  it("guards first, converts rupees to paise and revalidates on success", async () => {
    const state = await createExpenseAction(initialMoneyActionState, form(VALID));

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("money");
    expect(moneyService.createExpense).toHaveBeenCalledWith(ACTOR, {
      spentOn: "2026-12-22",
      category: "Supplies",
      amountPaise: 125_050,
      note: "Clippers",
    });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/admin/money");
    expect(state).toEqual({ outcome: "success", code: "expenseSaved" });
  });

  it("turns an empty note into null", async () => {
    await createExpenseAction(initialMoneyActionState, form({ ...VALID, note: "   " }));

    expect(moneyService.createExpense).toHaveBeenCalledWith(
      ACTOR,
      expect.objectContaining({ note: null }),
    );
  });

  it("rejects a malformed amount before the service", async () => {
    const state = await createExpenseAction(
      initialMoneyActionState,
      form({ ...VALID, amountRupees: "12,34.567" }),
    );

    expect(state.outcome).toBe("error");
    expect(state.code).toBe("validation");
    expect(state.fieldErrors?.amountRupees).toBeTruthy();
    expect(moneyService.createExpense).not.toHaveBeenCalled();
  });

  it("rejects zero, a bad date and an empty category", async () => {
    const zero = await createExpenseAction(
      initialMoneyActionState,
      form({ ...VALID, amountRupees: "0" }),
    );
    const badDate = await createExpenseAction(
      initialMoneyActionState,
      form({ ...VALID, spentOn: "2026-02-30" }),
    );
    const noCategory = await createExpenseAction(
      initialMoneyActionState,
      form({ ...VALID, category: "   " }),
    );

    expect(zero.fieldErrors?.amountRupees).toBeTruthy();
    expect(badDate.fieldErrors?.spentOn).toBeTruthy();
    expect(noCategory.fieldErrors?.category).toBeTruthy();
    expect(moneyService.createExpense).not.toHaveBeenCalled();
  });

  it("maps a forbidden service result", async () => {
    moneyService.createExpense.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    const state = await createExpenseAction(initialMoneyActionState, form(VALID));

    expect(state).toEqual({ outcome: "error", code: "forbidden" });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("maps an unavailable service result", async () => {
    moneyService.createExpense.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "raw", status: 503 },
    });

    const state = await createExpenseAction(initialMoneyActionState, form(VALID));

    expect(state).toEqual({ outcome: "error", code: "unavailable" });
  });

  it("stops when the guard denies (a redirect throws in the real app)", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(createExpenseAction(initialMoneyActionState, form(VALID))).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(moneyService.createExpense).not.toHaveBeenCalled();
  });
});
