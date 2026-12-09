import { connection } from "next/server";
import { buildHealthResponse } from "@/lib/health";

// Always answer at request time: a health check must report the current
// timestamp and must never be served from a build-time prerender.
export async function GET() {
  await connection();

  return Response.json(buildHealthResponse(new Date()));
}
