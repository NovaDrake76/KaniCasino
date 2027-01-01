import { describe, expect, it } from "vitest";
import { readOutcomes } from "./outcomeLines";

describe("readOutcomes", () => {
  it("reads plain lines as labels and skips the empty ones", () => {
    expect(readOutcomes("Yes\n\n  No  \n")).toEqual([{ label: "Yes" }, { label: "No" }]);
  });

  it("takes the odds after the last equals sign", () => {
    expect(readOutcomes("Under $40k = 15\nE = mc2 = 37,5%\nNo=47.5")).toEqual([
      { label: "Under $40k", odds: 15 },
      { label: "E = mc2", odds: 37.5 },
      { label: "No", odds: 47.5 },
    ]);
  });

  it("leaves a label alone when what follows is not a number", () => {
    expect(readOutcomes("A = B")).toEqual([{ label: "A = B" }]);
  });
});
