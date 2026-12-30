import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { collectPaymentAction } from "@/app/admin/today-actions";
import { CollectPayment } from "./collect-payment";

vi.mock("@/app/admin/today-actions", () => ({ collectPaymentAction: vi.fn() }));

describe("CollectPayment", () => {
  it.each(["Cash", "UPI"])(
    "submits a single %s receipt with the displayed balance and no actor fields",
    async (method) => {
      const action = vi.mocked(collectPaymentAction).mockReset().mockResolvedValue("recorded");
      render(
        <CollectPayment customer="Test customer" appointmentId="visit" balancePaise={17500} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Collect ₹175" }));
      fireEvent.click(screen.getByRole("radio", { name: method }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm payment" }));
      expect(await screen.findByRole("status")).toHaveTextContent("Payment recorded");
      expect(action).toHaveBeenCalledTimes(1);
      expect(Object.fromEntries(action.mock.calls[0]![1])).toEqual({
        method: method.toLowerCase(),
        appointmentId: "visit",
        expectedPaise: "17500",
      });
      expect(screen.queryByRole("button", { name: "Confirm payment" })).not.toBeInTheDocument();
    },
  );

  it("stops on a stale balance and leaves cancellation available", async () => {
    vi.mocked(collectPaymentAction).mockReset().mockResolvedValue("review");
    render(<CollectPayment customer="Test customer" appointmentId="visit" balancePaise={20000} />);
    fireEvent.click(screen.getByRole("button", { name: "Collect ₹200" }));
    fireEvent.click(screen.getByRole("radio", { name: "Cash" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm payment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("balance changed");
    expect(screen.getByRole("button", { name: "Confirm payment" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Collect ₹200" })).toBeEnabled();
  });
});
