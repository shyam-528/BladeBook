import { connection } from "next/server";
import { getBookingSettings } from "@/lib/data/booking";
import { getPublishedServices } from "@/lib/data/catalogue";
import { otpDeliveryAvailable } from "@/lib/integrations/notifier";
import { getStaffCatalogue } from "@/lib/server/catalogue";

// Check both the privileged settings read and anonymous catalogue visibility.
// A healthy process with an empty or unusable menu must not receive traffic.
export async function GET() {
  await connection();
  let ready = false;
  try {
    const [settings, services, staff] = await Promise.all([
      getBookingSettings(),
      getPublishedServices(),
      getStaffCatalogue(),
    ]);
    if (
      otpDeliveryAvailable() &&
      settings.status === "ok" &&
      services.status === "ok" &&
      staff.status === "ok"
    ) {
      const published = new Set(services.data.map(({ id }) => id));
      ready = staff.data.staff.some(({ serviceIds }) => serviceIds.some((id) => published.has(id)));
    }
  } catch {
    // Keep database and configuration errors out of public responses.
  }
  return Response.json(
    { ready },
    {
      status: ready ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
