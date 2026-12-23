import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  signInAction: vi.fn(),
}));

vi.mock("./actions", () => actions);

import { AdminLoginForm } from "./admin-login-form";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AdminLoginForm", () => {
  it("renders labelled fields with the right autocomplete hints", () => {
    render(<AdminLoginForm next="/admin/money" />);

    const email = screen.getByLabelText("Email");
    const password = screen.getByLabelText("Password");

    expect(email).toHaveAttribute("type", "email");
    expect(email).toHaveAttribute("autocomplete", "email");
    expect(email).toHaveAttribute("aria-describedby", "admin-email-hint");
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("autocomplete", "current-password");
    expect(password).toHaveAttribute("aria-describedby", "admin-password-hint");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(document.querySelector('input[name="next"]')).toHaveValue("/admin/money");
  });

  it("shows the validation error next to the field and in the summary", async () => {
    actions.signInAction.mockResolvedValue({
      error: "validation",
      fieldErrors: { email: true },
    });

    render(<AdminLoginForm next="/admin" />);

    fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Sign-in failed");
    });

    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Email")).toHaveAttribute(
      "aria-describedby",
      "admin-email-hint admin-email-error",
    );
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
  });

  it("announces a generic invalid-credentials error", async () => {
    actions.signInAction.mockResolvedValue({ error: "invalid" });

    render(<AdminLoginForm next="/admin" />);

    fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Email or password is not correct.");
    });
  });

  it("announces the rate-limited error without blaming the password", async () => {
    actions.signInAction.mockResolvedValue({ error: "rate_limited" });

    render(<AdminLoginForm next="/admin" />);

    fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Too many sign-in attempts. Please wait a few minutes and try again.",
      );
    });

    expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
  });
});
