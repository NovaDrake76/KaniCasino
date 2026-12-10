import { describe, it, expect, vi, afterEach } from "vitest";
import { BUST, IDLE, PART, PARTS, XMAS, flatFiles } from "./daisuArtFiles";
import { ART_VERSION } from "./daisuParts";
import { XMAS_VERSION } from "./xmasParts";

const DURING = new Date("2026-12-20T12:00:00Z");
const AFTER = new Date("2027-01-01T03:00:00Z");

// the preload runs once per page, so each case gets the module fresh, on a pinned clock
const warmAt = async (now: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.resetModules();
  const asked: string[] = [];
  vi.stubGlobal("Image", class { set src(v: string) { asked.push(v); } });
  const idle = vi.fn((cb: () => void) => cb());
  vi.stubGlobal("requestIdleCallback", idle);
  const { preloadDaisuArt } = await import("./daisuArtFiles");
  preloadDaisuArt();
  preloadDaisuArt();
  return { asked, idle };
};

describe("warming her drawings", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks for every layer once the page is idle, and only once", async () => {
    const { asked, idle } = await warmAt(AFTER);

    expect(idle).toHaveBeenCalledTimes(1);
    expect(asked).toEqual(PARTS.map(PART));
    // versioned, so a copy of last release's layer under the same name is never mixed into this drawing
    expect(asked).toContain(`/images/daisu/parts/base.webp?v=${ART_VERSION}`);
    expect(asked).toHaveLength(14);
  });

  it("asks for the hat and the ribbon too while she wears them", async () => {
    const { asked } = await warmAt(DURING);

    expect(asked).toEqual([...PARTS.map(PART), XMAS("hat"), XMAS("ribbon")]);
    expect(asked).toContain(`/images/daisu/xmas/hat.webp?v=${XMAS_VERSION}`);
  });
});

describe("her flat drawings", () => {
  // the same names as the sketch's, so they carry the version the layers do
  it("ask for this drawing, never a cached older one", () => {
    expect(flatFiles(AFTER)).toEqual({
      bust: `/images/daisu/bust.webp?v=${ART_VERSION}`,
      idle: `/images/daisu/idle.webp?v=${ART_VERSION}`,
    });
  });

  it("are the festive ones until the event ends", () => {
    expect(flatFiles(DURING)).toEqual({
      bust: `/images/daisu/xmas/bust.webp?v=${XMAS_VERSION}`,
      idle: `/images/daisu/xmas/idle.webp?v=${XMAS_VERSION}`,
    });
    expect(flatFiles(new Date(AFTER.getTime() - 1)).bust).toBe(XMAS("bust"));
  });

  it("are chosen once, when the page loads", () => {
    expect({ bust: BUST, idle: IDLE }).toEqual(flatFiles());
  });
});
