export interface DraftOutcome {
  label: string;
  odds?: number;
}

// one outcome per line, and "Yes = 11" opens that one at 11%
export const readOutcomes = (text: string): DraftOutcome[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(.+?)\s*=\s*(\d+(?:[.,]\d+)?)\s*%?$/);
      return match ? { label: match[1], odds: Number(match[2].replace(",", ".")) } : { label: line };
    });
