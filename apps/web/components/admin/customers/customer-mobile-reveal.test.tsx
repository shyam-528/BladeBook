import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ revealCustomerMobileAction: vi.fn() }));

vi.mock("@/app/admin/customers-actions", () => actions);

import { CustomerMobileReveal } from "./customer-mobile-reveal";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  actions.revealCustomerMobileAction.mockResolvedValue({
    outcome: "success",
    code: "mobileRevealed",
    revealedMobile: "+919876543210",
  });
});

describe("CustomerMobileReveal", () => {
  it("shows only the mask and no action when the role may not reveal", () => {
    render(
      <CustomerMobileReveal
        customerId={CUSTOMER_ID}
        maskedMobile="+91 ••••• 3210"
        canReveal={false}
      />,
    );

    expect(screen.getByText("Mobile: +91 ••••• 3210")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("+919876543210");
  });

  it("starts masked for the front desk", () => {
    render(
      <CustomerMobileReveal customerId={CUSTOMER_ID} maskedMobile="+91 ••••• 3210" canReveal />,
    );

    expect(screen.getByText(/\+91 ••••• 3210/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show full number" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("+919876543210");
  });

  it("shows the number after the audited action succeeds, and can hide it again", async () => {
    render(
      <CustomerMobileReveal customerId={CUSTOMER_ID} maskedMobile="+91 ••••• 3210" canReveal />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show full number" }));

    expect(await screen.findByText("+919876543210")).toBeInTheDocument();
    expect(actions.revealCustomerMobileAction).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Hide number" }));
    expect(screen.queryByText("+919876543210")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show full number" }));
    expect(await screen.findByText("+919876543210")).toBeVisible();
    expect(actions.revealCustomerMobileAction).toHaveBeenCalledTimes(2);
  });

  it("explains a forbidden reveal without showing a number", async () => {
    actions.revealCustomerMobileAction.mockResolvedValue({
      outcome: "error",
      code: "forbidden",
    });

    render(
      <CustomerMobileReveal customerId={CUSTOMER_ID} maskedMobile="+91 ••••• 3210" canReveal />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show full number" }));

    expect(await screen.findByText("Your role cannot do that.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("+919876543210");
  });
});
