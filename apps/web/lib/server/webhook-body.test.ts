// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readWebhookBody } from "./webhook-body";

const limit = 1024 * 1024;
function request(body: BodyInit, length?: number) {
  return new Request("http://localhost/webhook", {
    method: "POST",
    body,
    headers: length === undefined ? {} : { "content-length": String(length) },
  });
}

describe("webhook ingress", () => {
  it("preserves the signed text including BOM, whitespace and Unicode", async () => {
    const text = '\uFEFF  {"amount":"₹"}\r\n';
    expect(await readWebhookBody(request(text))).toBe(text);
  });

  it("accepts the byte boundary", async () => {
    const text = "a".repeat(limit);
    expect(await readWebhookBody(request(text))).toHaveLength(limit);
  });

  it("rejects declared oversized bodies before consuming the stream", async () => {
    const input = request("{}", limit + 1);
    expect(await readWebhookBody(input)).toMatchObject({ status: 413 });
    expect(input.bodyUsed).toBe(false);
  });

  it.each([undefined, 1])("counts actual bytes with length %s", async (length) => {
    const text = "₹".repeat(Math.ceil(limit / 3));
    expect(await readWebhookBody(request(text, length))).toMatchObject({ status: 413 });
  });

  it("rejects invalid UTF-8 instead of replacing signed bytes", async () => {
    expect(await readWebhookBody(request(new Uint8Array([0xff])))).toMatchObject({ status: 400 });
  });

  it("handles a body that is no longer readable", async () => {
    const input = request("{}");
    await input.text();
    expect(await readWebhookBody(input)).toMatchObject({ status: 400 });
  });
});
