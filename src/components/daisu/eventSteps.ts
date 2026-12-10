import type { PotStatus } from "../../services/daisu/DaisuService";

export interface EventStep {
  label: string;
  // where the milestone sits on the line, 0 to 1
  at: number;
  reached: boolean;
  current: boolean;
}

export interface EventLine {
  steps: EventStep[];
  progress: number;
  percent: number;
}

// the event as milestones on one line, the last one at its end: the gold reaches each as its week starts
export const eventLine = (event: PotStatus["event"], now: number): EventLine | null => {
  const tiers = event?.tiers;
  if (!event || !tiers?.length) return null;
  const end = Date.parse(event.endsAt);
  const starts = tiers.map((t) => Date.parse(t.from));
  if (!(end > starts[0])) return null;
  const last = tiers.length - 1;
  const steps = tiers.map((t, i) => ({
    label: `+${Math.round(t.rate * 100)}%`,
    at: last ? i / last : 1,
    reached: now >= starts[i],
    current: now >= starts[i] && now < (i < last ? starts[i + 1] : end),
  }));
  const percent = Math.round(event.rate * 100);
  const on = starts.filter((from) => now >= from).length - 1;
  if (on < 0) return { steps, percent, progress: 0 };
  if (on >= last) return { steps, percent, progress: 1 };
  return { steps, percent, progress: (on + (now - starts[on]) / (starts[on + 1] - starts[on])) / last };
};
