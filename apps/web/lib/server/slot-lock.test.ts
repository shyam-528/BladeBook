import { describe, expect, it } from "vitest";
import { withSlotLock } from "./slot-lock";

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

/** Lets queued microtasks and timers run. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("withSlotLock", () => {
  it("runs same-key tasks one at a time, in submission order", async () => {
    const events: string[] = [];

    const task = (name: string, gate: Promise<void>) =>
      withSlotLock("ordered", async () => {
        events.push(`${name}:start`);
        await gate;
        events.push(`${name}:end`);
      });

    const a = deferred();
    const b = deferred();
    const first = task("a", a.promise);
    const second = task("b", b.promise);

    // b cannot start while a holds the lock.
    await tick();
    expect(events).toEqual(["a:start"]);

    a.resolve();
    await first;
    await tick();
    expect(events).toEqual(["a:start", "a:end", "b:start"]);

    b.resolve();
    await second;
    expect(events).toEqual(["a:start", "a:end", "b:start", "b:end"]);
  });

  it("does not block a different key", async () => {
    const events: string[] = [];
    const gate = deferred();

    const slow = withSlotLock("separate-one", async () => {
      events.push("one:start");
      await gate.promise;
      events.push("one:end");
    });
    const fast = withSlotLock("separate-two", async () => {
      events.push("two");
    });

    await fast;
    expect(events).toEqual(["one:start", "two"]);

    gate.resolve();
    await slow;
  });

  it("releases the lock when the task throws", async () => {
    await expect(
      withSlotLock("throwing", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await expect(withSlotLock("throwing", async () => "after")).resolves.toBe("after");
  });
});
