import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Alert, AlertDescription, AlertTitle } from "./alert";

describe("Alert", () => {
  it("announces neutral messages politely as a status", () => {
    render(
      <Alert>
        <AlertTitle>Saved</AlertTitle>
        <AlertDescription>Your changes were saved.</AlertDescription>
      </Alert>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Your changes were saved.");
  });

  it("announces destructive messages immediately as an alert", () => {
    render(
      <Alert variant="destructive">
        <AlertTitle>Payment failed</AlertTitle>
        <AlertDescription>No money was taken.</AlertDescription>
      </Alert>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("No money was taken.");
  });

  it("allows an explicit role", () => {
    render(
      <Alert role="region" aria-label="Notice">
        Important
      </Alert>,
    );

    expect(screen.getByRole("region", { name: "Notice" })).toHaveTextContent("Important");
  });
});
