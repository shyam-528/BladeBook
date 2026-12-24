import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
const save = vi.hoisted(() => vi.fn());
vi.mock("@/app/admin/inventory-actions", () => ({ inventoryAction: save }));
import { InventorySection } from "./inventory-section";

const product = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Test oil",
  sku: "T1",
  pricePaise: 9005,
  stockQuantity: 1,
  isActive: true,
  reorderLevel: 4,
  description: null,
};

it("starts with an empty catalogue and an add form without a balance input", async () => {
  render(<InventorySection products={[]} movements={[]} reorder={[]} />);
  expect(screen.getByText("No products yet")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Add product" }));
  expect(await screen.findByLabelText("SKU")).toBeVisible();
  expect(document.querySelector('[name="stockQuantity"]')).toBeNull();
  expect(screen.getByLabelText("Active")).toBeChecked();
});
it("shows a reorder link and the stored price on edit", async () => {
  render(<InventorySection products={[product]} movements={[]} reorder={[product]} />);
  expect(screen.getByRole("link", { name: /3 below reorder level/ })).toHaveAttribute(
    "href",
    "#product-" + product.id,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit Test oil" }));
  expect(await screen.findByLabelText("Unit price (₹)")).toHaveValue("90.05");
});
it("shows a failed debit and keeps one movement id for the retry", async () => {
  save.mockResolvedValue({ outcome: "error", code: "stock" });
  render(<InventorySection products={[product]} movements={[]} reorder={[product]} />);
  fireEvent.click(screen.getByRole("button", { name: "Record movement for Test oil" }));
  const dialog = await screen.findByRole("dialog");
  const id = dialog.querySelector<HTMLInputElement>('[name="movementId"]')?.value;
  expect(id).toBeTruthy();
  fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "sale" } });
  fireEvent.change(within(dialog).getByLabelText("Change in units"), { target: { value: "-2" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Record movement" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(await screen.findByRole("alert")).toHaveTextContent("product is active");
  expect(Object.fromEntries(save.mock.calls[0]![1])).toMatchObject({
    movementId: id,
    id: product.id,
    reason: "sale",
    delta: "-2",
  });
  expect(dialog.querySelector<HTMLInputElement>('[name="movementId"]')?.value).toBe(id);
});
it("keeps history visible after deactivation and hides movement entry", () => {
  render(
    <InventorySection
      products={[{ ...product, isActive: false }]}
      reorder={[]}
      movements={[
        {
          id: "1",
          productId: product.id,
          createdAt: "2026-12-22T18:45:00Z",
          reason: "purchase",
          delta: 4,
          note: null,
        },
      ]}
    />,
  );
  expect(screen.queryByRole("button", { name: /Record movement/ })).toBeNull();
  expect(screen.getByText("+4")).toBeVisible();
  expect(screen.getByText(/23 Dec/)).toBeVisible();
});
