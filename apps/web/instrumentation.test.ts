import { expect, it, vi } from "vitest";
import { onRequestError } from "./instrumentation";

it.each([
  ["/app/admin/customers/[id]", "admin"],
  ["/api/v1/bookings/[id]", "api"],
  ["/book", "storefront"],
])("logs only fixed fields for %s", async (routePath, area) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await onRequestError(
      new Error("private error details"),
      { path: "/private?example=redact", method: "GET", headers: { cookie: "redact" } },
      { routePath, routeType: "render", routerKind: "App Router", revalidateReason: undefined },
    );
    expect(log.mock.calls).toEqual([
      [JSON.stringify({ event: "bladebook.request_error", area, type: "render" })],
    ]);
  } finally {
    log.mockRestore();
  }
});
