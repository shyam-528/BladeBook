import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./card";

describe("Card", () => {
  it("renders its sections", () => {
    render(
      <Card>
        <CardHeader>
          <CardTitle>Haircut</CardTitle>
          <CardDescription>Wash, cut and style.</CardDescription>
        </CardHeader>
        <CardContent>30 minutes</CardContent>
      </Card>,
    );

    expect(screen.getByText("Haircut")).toBeInTheDocument();
    expect(screen.getByText("Wash, cut and style.")).toBeInTheDocument();
    expect(screen.getByText("30 minutes")).toBeInTheDocument();
  });
});
