export const HEALTH_SERVICE_NAME = "bladebook-web";

export interface HealthResponse {
  status: "ok";
  service: typeof HEALTH_SERVICE_NAME;
  timestamp: string;
}

/**
 * Builds the health payload. The current time is passed in so the result is
 * deterministic and testable.
 */
export function buildHealthResponse(now: Date): HealthResponse {
  return {
    status: "ok",
    service: HEALTH_SERVICE_NAME,
    timestamp: now.toISOString(),
  };
}
