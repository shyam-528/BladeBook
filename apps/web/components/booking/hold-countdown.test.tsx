import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HoldCountdown } from "./hold-countdown";

describe("HoldCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts down from the server expiry as text", () => {
    render(
      <HoldCountdown
        expiresAt={new Date(Date.now() + 61_000).toISOString()}
        timeZone="Asia/Kolkata"
      />,
    );

    expect(screen.getByRole("timer")).toHaveTextContent("01:01");
    expect(screen.getByRole("timer")).toHaveAccessibleName("Time left to finish");

    act(() => vi.advanceTimersByTime(2000));

    expect(screen.getByRole("timer")).toHaveTextContent("00:59");
  });

  it("announces one minute left and expiry only once each", () => {
    const onExpire = vi.fn();

    render(
      <HoldCountdown
        expiresAt={new Date(Date.now() + 61_000).toISOString()}
        timeZone="Asia/Kolkata"
        onExpire={onExpire}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("");

    act(() => vi.advanceTimersByTime(2000));

    expect(screen.getByRole("status")).toHaveTextContent("1 minute left");
    expect(onExpire).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(59_000));

    expect(screen.getByRole("timer")).toHaveTextContent("00:00");
    expect(screen.getByRole("status")).toHaveTextContent("Hold expired");
    expect(onExpire).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(5000));

    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("reports an already-expired hold on mount", () => {
    const onExpire = vi.fn();

    render(
      <HoldCountdown
        expiresAt={new Date(Date.now() - 1000).toISOString()}
        timeZone="Asia/Kolkata"
        onExpire={onExpire}
      />,
    );

    expect(screen.getByRole("timer")).toHaveTextContent("00:00");
    expect(onExpire).toHaveBeenCalledTimes(1);
  });
});
