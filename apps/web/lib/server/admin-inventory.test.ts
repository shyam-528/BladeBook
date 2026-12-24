import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ readInventory: vi.fn(), writeInventory: vi.fn() }));
const scan = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data/admin-inventory", () => db);
vi.mock("./operations-reports", () => ({ scanLowStock: scan }));

import { changeInventory, loadInventory } from "./admin-inventory";

const owner = { role: "owner", staffId: "staff", displayName: "Owner" } as const;
const product = {
  kind: "product",
  name: " Test ",
  sku: " T1 ",
  description: "",
  price: "90.05",
  reorderLevel: "4",
  isActive: true,
};
const movement = {
  kind: "movement",
  id: "11111111-1111-4111-8111-111111111111",
  movementId: "22222222-2222-4222-8222-222222222222",
  delta: "-2",
  reason: "sale",
  note: "",
};

beforeEach(() => {
  vi.resetAllMocks();
  db.writeInventory.mockResolvedValue("saved");
  scan.mockResolvedValue({});
});

it.each(["barber", "receptionist"] as const)(
  "blocks %s reads and writes before the database",
  async (role) => {
    const actor = { ...owner, role };
    expect(await loadInventory(actor)).toBeNull();
    expect(await changeInventory(actor, "movement", movement)).toMatchObject({
      status: "error",
      error: { code: "FORBIDDEN" },
    });
    expect(db.readInventory).not.toHaveBeenCalled();
    expect(db.writeInventory).not.toHaveBeenCalled();
  },
);

it("shows low active products independently of A24", async () => {
  const low = { ...product, reorderLevel: 3, stockQuantity: 2 };
  db.readInventory.mockResolvedValue({
    products: [low, { ...low, isActive: false }, { ...low, stockQuantity: 3 }],
    movements: [],
  });
  expect((await loadInventory(owner))?.reorder).toEqual([low]);
});

it("converts rupees and ignores a submitted balance and paise", async () => {
  await changeInventory(owner, "product", { ...product, stockQuantity: 100, pricePaise: 1 });
  expect(db.writeInventory).toHaveBeenCalledWith({
    ...product,
    price: 9005,
    name: "Test",
    sku: "T1",
    description: null,
    reorderLevel: 4,
  });
  expect(scan).toHaveBeenCalledOnce();
});

it.each([
  { name: " " },
  { sku: "" },
  { price: "1.001" },
  { price: "-1" },
  { reorderLevel: "-1" },
  { reorderLevel: "1.5" },
  { id: "bad" },
])("rejects bad product values %o", async (values) => {
  expect(await changeInventory(owner, "product", { ...product, ...values })).toMatchObject({
    code: "validation",
  });
  expect(db.writeInventory).not.toHaveBeenCalled();
});

it.each([
  { delta: "0" },
  { delta: "2" },
  { delta: "-1.5" },
  { reason: "return" },
  { reason: "invalid" },
  { movementId: "" },
  { note: "x".repeat(501) },
])("rejects invalid movements %#", async (values) => {
  expect(await changeInventory(owner, "movement", { ...movement, ...values })).toMatchObject({
    code: "validation",
  });
  expect(db.writeInventory).not.toHaveBeenCalled();
  expect(scan).not.toHaveBeenCalled();
});

it("does not retry a committed change when the alert scan fails", async () => {
  scan.mockRejectedValue(new Error("offline"));
  expect(await changeInventory(owner, "movement", movement)).toEqual({ code: "saved" });
  expect(db.writeInventory).toHaveBeenCalledWith({ ...movement, delta: -2, note: null });
  expect(db.writeInventory).toHaveBeenCalledOnce();
});
it("reports a rejected debit without running A24", async () => {
  db.writeInventory.mockResolvedValue("stock");
  expect(await changeInventory(owner, "movement", movement)).toEqual({ code: "stock" });
  expect(scan).not.toHaveBeenCalled();
});
