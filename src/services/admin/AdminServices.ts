import { Badge } from "../badges/BadgeService";
import api from "../api";

export interface AdminOverview {
  users: { total: number; new: number; active: number };
  economy: { supply: number; houseBalance: number; escrow: number };
}

export interface GameLine {
  game: string;
  plays: number;
  wagered: number;
  paidOut: number;
  net: number;
  uniquePlayers: number;
  biggestWin: number;
  theoRtp: number | null;
}

export interface TimeseriesPoint {
  day: string;
  wagered: number;
  paidOut: number;
  ggr: number;
  faucet: number;
  players: number;
}

export interface AdminBigWin {
  userId: string;
  username: string;
  profilePicture: string;
  type: string;
  amount: number;
  bet: number | null;
  multiple: number | null;
  at: string;
}

export interface AdminPlayerDetail {
  user: {
    id: string;
    username: string;
    profilePicture: string;
    level: number;
    xp: number;
    walletBalance: number;
    isAdmin: boolean;
    weeklyWinnings: number;
    joined: string;
    inventoryCount: number;
    referredBy: string | null;
    referrals: number;
    badges: Badge[];
  };
  totals: {
    wagered: number;
    won: number;
    net: number;
    faucet: number;
    marketSpent: number;
    marketEarned: number;
    itemsSold: number;
    biggestWin: { type: string | null; amount: number };
    lastActive: string | null;
  };
  games: { game: string; plays: number; wagered: number; won: number; net: number }[];
  recent: { type: string; direction: "credit" | "debit"; amount: number; balanceAfter: number; createdAt: string }[];
}

export interface AdminGameStats {
  games: GameLine[];
  houseLines: { type: string; net: number; count: number }[];
  issuance: { type: string; issued: number; count: number }[];
}

export interface AdminCaseRow {
  caseId: string;
  title: string;
  image: string | null;
  price: number | null;
  opens: number;
  spent: number;
  lastOpened: string;
}

export interface AdminUserRow {
  id: string;
  username: string;
  profilePicture: string;
  level: number;
  walletBalance: number;
  isAdmin: boolean;
  joined: string;
  wagered: number;
  lastActive: string | null;
  referredBy: string | null;
}

export interface AdminUsersPage {
  total: number;
  page: number;
  pages: number;
  users: AdminUserRow[];
}

const withDays = (days: number | null) => (days ? { days } : {});

export const getAdminOverview = async (days: number | null): Promise<AdminOverview> =>
  (await api.get("/admin/stats/overview", { params: withDays(days) })).data;

export const getAdminGameStats = async (days: number | null): Promise<AdminGameStats> =>
  (await api.get("/admin/stats/games", { params: withDays(days) })).data;

export const getAdminCaseStats = async (days: number | null): Promise<AdminCaseRow[]> =>
  (await api.get("/admin/stats/cases", { params: withDays(days) })).data;

export const getAdminUserStats = async (
  days: number | null,
  page: number,
  search: string
): Promise<AdminUsersPage> =>
  (await api.get("/admin/stats/users", { params: { ...withDays(days), page, search } })).data;

export const getAdminTimeseries = async (days: number | null): Promise<TimeseriesPoint[]> =>
  (await api.get("/admin/stats/timeseries", { params: withDays(days) })).data;

export const getAdminBigWins = async (days: number | null): Promise<AdminBigWin[]> =>
  (await api.get("/admin/stats/wins", { params: withDays(days) })).data;

export const getAdminPlayerDetail = async (id: string, days: number | null): Promise<AdminPlayerDetail> =>
  (await api.get(`/admin/stats/users/${id}`, { params: withDays(days) })).data;

export interface AdminLimit {
  at: string;
  reason: string;
  by: { id: string; username: string | null } | null;
}

export interface AdminSharedAccount {
  id: string;
  username: string;
  level: number;
  verified: boolean;
  limited: boolean;
  disabled: boolean;
  lastAt: string;
}

// a player's standing: how they are verified, whether staff limited them, and who else uses their addresses
export interface AdminAccount {
  verification: { verified: boolean; via: "google" | "email" | "discord" | null; email: string | null };
  limited: AdminLimit | null;
  disabled: boolean;
  addresses: number;
  shared: { hash: string; lastAt: string; accounts: AdminSharedAccount[]; more: number }[];
}

export interface AdminLimitedRow {
  id: string;
  username: string;
  level: number;
  limited: AdminLimit;
}

export const getAdminAccount = async (id: string): Promise<AdminAccount> =>
  (await api.get(`/admin/users/${id}/account`)).data;

export const limitAccount = async (id: string, reason: string): Promise<{ limited: AdminLimit }> =>
  (await api.put(`/admin/users/${id}/limit`, { reason })).data;

export const liftLimit = async (id: string): Promise<{ limited: null }> =>
  (await api.delete(`/admin/users/${id}/limit`)).data;

export const getLimitedAccounts = async (): Promise<AdminLimitedRow[]> => (await api.get("/admin/limits")).data.accounts;

export interface AdminCoupon {
  id: string;
  code: string;
  amount: number;
  redeemed: number;
  maxRedemptions: number;
  expiresAt: string;
  disabledAt: string | null;
  source: "discord" | "admin";
  createdAt: string;
}

export interface NewCoupon {
  amount: number;
  maxRedemptions: number;
  minutes: number;
  code?: string;
}

export const getCoupons = async (): Promise<AdminCoupon[]> => (await api.get("/admin/coupons")).data.coupons;

export const createCoupon = async (body: NewCoupon): Promise<AdminCoupon> => (await api.post("/admin/coupons", body)).data;

export const disableCoupon = async (id: string): Promise<AdminCoupon> => (await api.post(`/admin/coupons/${id}/disable`)).data;

export interface AdminMarket {
  _id: string;
  slug: string;
  title: string;
  description: string;
  image?: string;
  category: string;
  status: "open" | "closed" | "resolved" | "void";
  endsAt?: string;
  volume: number;
  traders: number;
  vigBps: number;
  exposureCap: number;
  boardOrder: number;
  resolvedOutcome?: string;
  resolutionNote?: string;
  // the most the house would owe if the worst outcome came true
  worstCase: number;
  outcomes: { key: string; label: string; image?: string; priceBps: number; shares: number; volume: number }[];
}

export interface NewMarket {
  title: string;
  description?: string;
  image?: string;
  category?: string;
  endsAt?: string | null;
  outcomes: { label: string; odds?: number }[];
  impactBps?: number;
  exposureCap?: number;
  boardOrder?: number;
}

export const getAdminMarkets = async (status?: string): Promise<AdminMarket[]> =>
  (await api.get("/admin/predictions", { params: status ? { status } : {} })).data.predictions;

export const createAdminMarket = async (body: NewMarket): Promise<AdminMarket> =>
  (await api.post("/admin/predictions", body)).data;

export const closeAdminMarket = async (id: string) => (await api.post(`/admin/predictions/${id}/close`)).data;

export const reopenAdminMarket = async (id: string) => (await api.post(`/admin/predictions/${id}/reopen`)).data;

export const resolveAdminMarket = async (id: string, outcome: string, note: string) =>
  (await api.post(`/admin/predictions/${id}/resolve`, { outcome, note })).data;

export const voidAdminMarket = async (id: string, note: string) =>
  (await api.post(`/admin/predictions/${id}/void`, { note })).data;

export const updateAdminMarket = async (id: string, body: Partial<NewMarket> & { boardOrder?: number }) =>
  (await api.put(`/admin/predictions/${id}`, body)).data;

export interface HeldReferral {
  id: string;
  username: string;
  level: number;
  verified: boolean;
  daysPlayed: number;
  wagered: number;
  bonusPending: boolean;
  milestonePaid: boolean;
  referrer: { id: string; username: string | null };
}

export const getHeldReferrals = async (): Promise<HeldReferral[]> => (await api.get("/admin/referrals/held")).data;

export const reviewReferral = async (
  id: string,
  decision: "approved" | "rejected"
): Promise<{ decision: string; paid: { bonus: boolean; milestone: boolean } }> =>
  (await api.post(`/admin/referrals/${id}/review`, { decision })).data;
