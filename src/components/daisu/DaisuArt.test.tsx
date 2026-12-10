import { describe, it, expect, vi, afterEach } from "vitest";
import { render } from "@testing-library/react";
import DaisuArt from "./DaisuArt";
import { JAR } from "./daisuParts";
import { HAT_HEADROOM } from "./xmasParts";

const at = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
};

const draw = () => render(<DaisuArt fill={1} expression="default" pops={[{ id: 1, amount: 50, x: 0 }]} />).container;
const img = (root: HTMLElement, file: string) => root.querySelector<HTMLImageElement>(`img[src*="${file}"]`);
// the box she is drawn in, then the stack that shrinks inside it while she wears the hat
const stackOf = (root: HTMLElement) => root.firstElementChild?.firstElementChild as HTMLElement;
const popTop = (root: HTMLElement) => parseFloat(root.querySelector<HTMLElement>("span.text-accent-gold")?.style.top || "");

describe("her christmas look", () => {
  afterEach(() => vi.useRealTimers());

  it("puts the hat on top of every layer and the ribbon on the jar during the event", () => {
    at("2026-12-20T12:00:00Z");
    const root = draw();

    const hat = img(root, "/xmas/hat.webp");
    const ribbon = img(root, "/xmas/ribbon.webp");
    expect(hat).not.toBeNull();
    expect(ribbon).not.toBeNull();
    // drawn last, so nothing of her covers it
    const layers = [...root.querySelectorAll("img")];
    expect(layers[layers.length - 1]).toBe(hat);
    // the ribbon rides in the jar's own layer, so it shakes and glows with it
    const jar = ribbon?.parentElement;
    expect(jar?.querySelector('img[src*="/parts/jar-4.webp"]')).not.toBeNull();
    expect(jar?.className).toContain("daisu-glow");
  });

  it("shrinks her into the same box so the hat fits, and keeps the numbers on the jar", () => {
    at("2026-12-20T12:00:00Z");
    const root = draw();

    const fit = 1 / (1 + HAT_HEADROOM);
    expect(stackOf(root).style.transform).toBe(`scale(${fit})`);
    expect(stackOf(root).style.transformOrigin).toBe("50% 100%");
    // the jar's top, scaled from the bottom edge, is where the numbers rise from
    expect(popTop(root)).toBeCloseTo(100 - (100 - JAR.top) * fit, 3);
  });

  it("is her usual self once the event is over", () => {
    at("2027-01-01T03:00:00Z");
    const root = draw();

    expect(img(root, "/xmas/")).toBeNull();
    expect(stackOf(root).style.transform).toBe("");
    expect(popTop(root)).toBeCloseTo(JAR.top, 3);
  });
});
