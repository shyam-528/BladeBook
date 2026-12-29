import { expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import BarbersPage from "./page";

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

it("sends old barber links to the service catalogue", () => {
  BarbersPage();
  expect(redirect).toHaveBeenCalledWith("/services");
});
