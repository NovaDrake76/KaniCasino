import { describe, it, expect } from "vitest";
import { eventLine } from "./eventSteps";

const event = {
  key: "xmas" as const,
  rate: 0.5,
  endsAt: "2027-01-01T03:00:00.000Z",
  tiers: [
    { rate: 0.25, from: "2026-12-10T03:00:00.000Z" },
    { rate: 0.5, from: "2026-12-17T03:00:00.000Z" },
    { rate: 1, from: "2026-12-24T03:00:00.000Z" },
  ],
};

describe("the event's milestones under the jar", () => {
  it("names each milestone, marks the ones reached and the one running", () => {
    const line = eventLine(event, Date.parse("2026-12-20T15:00:00Z"));
    expect(line?.steps.map((s) => s.label)).toEqual(["+25%", "+50%", "+100%"]);
    expect(line?.steps.map((s) => s.reached)).toEqual([true, true, false]);
    expect(line?.steps.map((s) => s.current)).toEqual([false, true, false]);
  });

  it("spreads the milestones evenly with the last at the end, the gold halfway through a week sits halfway to the next", () => {
    const line = eventLine(event, Date.parse("2026-12-20T15:00:00Z"));
    expect(line?.steps.map((x) => x.at)).toEqual([0, 0.5, 1]);
    expect(line?.progress).toBeCloseTo(0.75, 6);
    expect(line?.percent).toBe(50);
  });

  it("fills the line once the last milestone is reached, and keeps it empty before the start", () => {
    expect(eventLine(event, Date.parse("2026-12-01T00:00:00Z"))?.progress).toBe(0);
    expect(eventLine(event, Date.parse("2026-12-24T03:00:00Z"))?.progress).toBe(1);
    expect(eventLine(event, Date.parse("2026-12-30T00:00:00Z"))?.progress).toBe(1);
  });

  it("draws nothing without an event, or for one that sends no steps", () => {
    expect(eventLine(null, Date.now())).toBeNull();
    expect(eventLine({ key: "xmas", rate: 0.25, endsAt: event.endsAt }, Date.now())).toBeNull();
  });
});
