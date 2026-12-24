import type { Instrumentation } from "next";

// Only emit fixed categories. Request paths can contain booking tokens.
// Configure a production collector for this event and separate HTTP 5xx alerts.
export const onRequestError: Instrumentation.onRequestError = (_error, _request, context) => {
  const path = context.routePath.replace(/^\/app\//, "/");
  const area = /^\/admin(\/|$)/.test(path)
    ? "admin"
    : path.startsWith("/api/")
      ? "api"
      : "storefront";
  console.error(
    JSON.stringify({ event: "bladebook.request_error", area, type: context.routeType }),
  );
};
