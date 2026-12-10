import api from "../api";
import { noteServerTime } from "../serverClock";

export type PickGame = "slots" | "dice" | "plinko" | "mines" | "blackjack" | "hilo" | "scratch";

// the extra tenth of a take, spendable on one game until its clock runs out
export interface PotBonus {
  game: PickGame;
  amount: number;
  expiresAt: string | null;
  expired: boolean;
}

export interface PotStatus {
  fill: number;
  full: number;
  amount: number;
  fullAt: string;
  cycleMs: number;
  clickRate: number;
  fullBonus: number;
  creditShare: number;
  pick: PickGame;
  nextPick: PickGame;
  pickProgress: number;
  creditTtlMs: number;
  bonuses: PotBonus[];
  serverTime?: string;
  // the next take would be met with her "still there?"
  stillThere?: boolean;
  // a running event that makes the pot pay more, and by how much (0.25 is a quarter more)
  event?: { key: "xmas"; rate: number; endsAt: string; tiers?: { rate: number; from: string }[] } | null;
}

export interface PotClaim {
  amount: number;
  credit: number;
  pick: PickGame;
  fill: number;
  pickChanged: boolean;
  walletBalance: number;
  nextBonus: string;
  status: PotStatus;
}

export async function getPotStatus(): Promise<PotStatus> {
  const res = await api.get("/daisu/status");
  noteServerTime(res.data?.serverTime);
  return res.data;
}

export type TourStatus = "offered" | "active" | "skipped" | "done";
export type TourStep = "pot" | "case" | "open" | "drop" | "game" | "bet" | "range" | "play" | "done";

// a replay is the footer asking for the tour again, which the server takes from a finished or skipped one
export async function saveTour(status: TourStatus, step?: TourStep, replay?: boolean): Promise<void> {
  await api.post("/daisu/tour", { status, step, replay });
}

// her event talk was closed or read to the end; the server never offers it to this account again
export async function markIntroSeen(key: string): Promise<void> {
  await api.post("/daisu/intro", { key });
}

export async function claimPot(): Promise<PotClaim> {
  const res = await api.post("/daisu/claim");
  noteServerTime(res.data?.status?.serverTime);
  return res.data;
}

// her "still there?" answered: takes are open again for the next hour
export async function answerStillThere(): Promise<PotStatus> {
  const res = await api.post("/daisu/still-there");
  noteServerTime(res.data?.status?.serverTime);
  return res.data.status;
}

// the page telling the server its player is around; never sent for a click on the jar
export async function sayHere(): Promise<void> {
  await api.post("/daisu/here");
}
