import { describe, it, expect, vi, afterEach } from "vitest";
import { XMAS_END, isXmas } from "./xmas";

describe("the christmas look", () => {
  afterEach(() => vi.useRealTimers());

  it("is on from the deploy until the event ends", () => {
    expect(isXmas(new Date("2026-12-10T00:00:00Z"))).toBe(true);
    expect(isXmas(new Date(XMAS_END.getTime() - 1))).toBe(true);
  });

  it("comes down by itself at the end", () => {
    expect(isXmas(XMAS_END)).toBe(false);
    expect(isXmas(new Date("2027-03-01T00:00:00Z"))).toBe(false);
  });

  it("reads the clock when not given a time", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T20:00:00Z"));
    expect(isXmas()).toBe(true);
    vi.setSystemTime(new Date("2027-01-05T00:00:00Z"));
    expect(isXmas()).toBe(false);
  });
});
