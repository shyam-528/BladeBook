import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ saveCustomerNoteAction: vi.fn() }));

vi.mock("@/app/admin/customers-actions", () => actions);

import { CustomerNoteCard } from "./customer-note-card";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  actions.saveCustomerNoteAction.mockResolvedValue({ outcome: "success", code: "noteSaved" });
});

describe("CustomerNoteCard", () => {
  it("shows the note read-only to the receptionist", () => {
    render(<CustomerNoteCard customerId={CUSTOMER_ID} notes="Low fade" canEdit={false} />);

    expect(screen.getByText("Low fade")).toBeInTheDocument();
    expect(screen.getByText("Only the owner can edit style notes.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows an honest empty note", () => {
    render(<CustomerNoteCard customerId={CUSTOMER_ID} notes={null} canEdit={false} />);

    expect(screen.getByText("No style notes yet.")).toBeInTheDocument();
  });

  it("lets the owner edit and reports a saved note", async () => {
    render(<CustomerNoteCard customerId={CUSTOMER_ID} notes="Low fade" canEdit />);

    const field = screen.getByRole("textbox", { name: "Note" });
    expect(field).toHaveValue("Low fade");

    fireEvent.change(field, { target: { value: "Prefers a skin fade" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    expect(await screen.findByText("Style note saved.")).toBeInTheDocument();
    expect(actions.saveCustomerNoteAction).toHaveBeenCalled();
  });

  it("keeps the typed value and shows a field error", async () => {
    actions.saveCustomerNoteAction.mockResolvedValue({
      outcome: "error",
      code: "validation",
      fieldErrors: { notes: "Use at most 2000 characters." },
    });

    render(<CustomerNoteCard customerId={CUSTOMER_ID} notes={null} canEdit />);

    const field = screen.getByRole("textbox", { name: "Note" });
    fireEvent.change(field, { target: { value: "Too long" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    expect(await screen.findByText("Use at most 2000 characters.")).toBeInTheDocument();
    expect(field).toHaveValue("Too long");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });
});
