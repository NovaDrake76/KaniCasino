import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render } from "@testing-library/react";
import DaisuArt from "./DaisuArt";
import UserContext from "../../UserContext";
import { closeIntro, XMAS_INTRO } from "./xmasLook";

const draw = (userData: Record<string, unknown>) =>
  render(
    <UserContext.Provider value={{ userData }}>
      <DaisuArt fill={1} expression="default" />
      <DaisuArt fill={1} expression="default" bust />
    </UserContext.Provider>
  ).container;
const srcs = (root: HTMLElement) => [...root.querySelectorAll("img")].map((i) => i.getAttribute("src") || "");

describe("the hat before her intro", () => {
  afterEach(() => vi.useRealTimers());

  it("stays off the page while the intro is owed, and goes on once it is closed", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    const root = draw({ id: "surprised", features: { daisu: true }, intro: XMAS_INTRO });
    expect(srcs(root).some((s) => s.includes("/xmas/"))).toBe(false);

    act(() => closeIntro("surprised"));
    expect(srcs(root).filter((s) => s.includes("/xmas/")).length).toBe(3);
  });

  it("is on from the start for a player who is owed no intro", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    const root = draw({ id: "low", features: { daisu: true }, intro: null });
    expect(srcs(root).some((s) => s.includes("/xmas/hat"))).toBe(true);
  });
});
