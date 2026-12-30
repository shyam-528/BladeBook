// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { POST as account, GET as profile } from "@/app/api/v1/account/route";
import { POST as hold } from "@/app/api/v1/holds/route";
import { POST as confirm } from "@/app/api/v1/bookings/route";
import { GET as history } from "@/app/api/v1/me/appointments/route";
import { POST as cancel } from "@/app/api/v1/me/appointments/[id]/cancel/route";
import { getAvailability } from "@/lib/server/availability";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

// Creates two disposable identities and visits. Never run against the demo stack.
it.skipIf(process.env.HG_LOGIN_TEST !== "1")(
  "isolates two password accounts sharing one phone, including after login and cancellation",
  async () => {
    if (process.env.NEXT_PUBLIC_SUPABASE_URL !== "http://127.0.0.1:55321")
      throw Error("Requires the disposable test stack");
    const admin = getSupabaseAdminClient();
    if (!admin) throw Error("Missing isolated database configuration");
    const mobile = "9" + String(Date.now()).slice(-9);
    const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
    const request = (body?: object, headers: Record<string, string> = {}) =>
      new Request("http://localhost/api/v1/account", {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
    const loginHeaders = { "x-honeyglow-account": "1" };
    const signup = async (username: string) => {
      const details = { username, password: randomUUID(), mobile, fullName: username };
      const response = await account(request({ ...details, action: "register" }, loginHeaders));
      expect(response.status, "registration").toBe(200);
      expect(response.headers.get("set-cookie")?.includes("HttpOnly")).toBe(true);
      const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
      return { details, headers: { cookie, "x-honeyglow-customer": username } };
    };
    const a = await signup("first" + suffix);
    const b = await signup("second" + suffix);
    expect(
      (await account(request({ ...a.details, action: "register" }, loginHeaders))).status,
    ).toBe(409);
    expect(
      (
        await account(
          request({ ...a.details, password: randomUUID(), action: "login" }, loginHeaders),
        )
      ).status,
    ).toBe(401);
    const service = await admin.from("services").select("id").eq("slug", "haircut").single();
    if (!service.data) throw Error("Seeded haircut required");
    const date = (offset: number) =>
      new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    const slots = await getAvailability({ service: service.data.id, from: date(2), to: date(6) });
    if (slots.status !== "ok") throw Error("Availability failed");
    const book = async (headers: typeof a.headers, index: number) => {
      const slot = slots.data.anyBarber[index];
      if (!slot) throw Error("Missing slot");
      const held = await hold(
        request({ serviceId: service.data!.id, staffId: slot.staffId, startsAt: slot.startsAt }),
      );
      expect(held.status, "hold").toBe(201);
      const { id, manageToken } = (await held.json()).data;
      const response = await confirm(
        request(
          {
            holdId: id,
            manageToken,
            mobile,
            consent: { bookingMessages: false, marketingMessages: false },
          },
          headers,
        ),
      );
      expect(response.status, "confirm").toBe(201);
      const result = (await response.json()).data;
      expect(result.savedToAccount).toBe(true);
      expect("manageToken" in result).toBe(false);
      return id;
    };
    const first = await book(a.headers, 0);
    const second = await book(b.headers, 10);
    const list = async (headers: typeof a.headers) => {
      const response = await history(request(undefined, headers));
      expect(response.status, "account history").toBe(200);
      return (await response.json()).data;
    };
    expect((await list(a.headers)).upcoming.map((r: { id: string }) => r.id)).toEqual([first]);
    expect((await list(b.headers)).upcoming.map((r: { id: string }) => r.id)).toEqual([second]);
    expect(
      (await history(request(undefined, { ...a.headers, cookie: b.headers.cookie }))).status,
    ).toBe(401);
    const params = { params: Promise.resolve({ id: first }) };
    expect((await cancel(request({}, b.headers), params)).status).toBe(404);
    const logout = await account(request({ action: "logout" }, { ...a.headers, ...loginHeaders }));
    expect(logout.headers.get("set-cookie")?.includes("Max-Age=0")).toBe(true);
    expect((await (await profile(request())).json()).data).toBeNull();
    const login = await account(request({ ...a.details, action: "login" }, loginHeaders));
    expect(login.status, "signing back in").toBe(200);
    const headers = { ...a.headers, cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    expect((await list(headers)).upcoming[0].id).toBe(first);
    expect((await cancel(request({}, headers), params)).status).toBe(200);
    expect((await list(headers)).history[0].id).toBe(first);
    expect((await list(b.headers)).upcoming[0].id).toBe(second);
  },
  60000,
);
