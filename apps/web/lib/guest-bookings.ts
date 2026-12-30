import type { MyAppointment } from "@/lib/server/me";

export type GuestAppointment = Omit<MyAppointment, "createdAt" | "cancelledAt">;
export type Access = { id: string; token: string };
const key = "honeyglow.guestBookings";

function valid(value: unknown): value is Access {
  if (!value || typeof value !== "object") return false;
  const { id, token } = value as Partial<Access>;
  return (
    typeof id === "string" &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) &&
    typeof token === "string" &&
    /^(?:[\w-]{32}|[\w-]{43})$/.test(token)
  );
}

export function savedBookings(): Access[] {
  try {
    const values: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(values) ? values.filter(valid).slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveBookings(values: Access[]) {
  try {
    if (values.length)
      sessionStorage.setItem(key, JSON.stringify(values.filter(valid).slice(0, 20)));
    else sessionStorage.removeItem(key);
  } catch {
    // Private links can still be opened with browser storage disabled.
  }
}

export function rememberBooking(access: Access) {
  saveBookings([access, ...savedBookings().filter((item) => item.id !== access.id)]);
}

export function privatePath(access: Access) {
  return "/my-bookings#" + new URLSearchParams(access).toString();
}

export function readLink(fragment: string) {
  const params = new URLSearchParams(fragment.slice(1));
  const access = { id: params.get("id"), token: params.get("token") };
  return valid(access) ? access : null;
}
