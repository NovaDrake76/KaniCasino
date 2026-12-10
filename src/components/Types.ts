import { FanRank } from "../services/fandom/FandomService";
import { Badge, BadgeKey } from "../services/badges/BadgeService";
import type { UnlockKey } from "../services/daisu/ShopService";
import type { AccountLimit, Verification } from "../services/account/AccountService";

export interface User {
    id: string;
    _id: string;
    level: number;
    profilePicture: string;
    username: string;
    weeklyWinnings: number;
    xp: number;
    nextBonus: string;
    walletBalance: number;
    hasUnreadNotifications: boolean;
    fixedItem: {
        image: string;
        name: string;
        description: string;
        rarity: string;
    }
    fanRank?: FanRank;
    badge?: Badge | null;
    badges?: Badge[];
    selectedBadge?: BadgeKey | null;
    collectionRank?: {
        distinct: number;
        total: number;
        rank: number;
    };
    // betas this account is in, as the server sees them
    features?: { daisu?: boolean; rainWarning?: boolean };
    // daisu's first-login tour, null for accounts from before it or an offer that lapsed
    onboarding?: { status: "offered" | "active" | "skipped" | "done"; step: string | null; returning?: boolean } | null;
    // her talk about a running event, named by the server only while it is due for this account
    intro?: string | null;
    // what daisu's shop has opened for an account in her beta; absent for everyone else
    unlocks?: UnlockKey[];
    // the xp multipliers her boosts and charms add up to
    xpBoost?: { all?: number; [game: string]: number | undefined };
    // item ids whose every copy the bulk sells leave alone
    favoriteItems?: string[];
    // whether the account is verified, and when the gated features start needing it
    verification?: Verification;
    // set while staff have the account limited, with the reason the player is shown
    limited?: AccountLimit | null;

}

export interface IMarketItem {
    _id: string;
    sellerId: {
        _id: string;
        username: string;
    }
    item: {
        _id: string;
        name: string;
        image: string;
        uniqueId: string
    };
    price: number;
    itemName: string;
    itemImage: string;
    __v: number;
    uniqueId: string;
}

export interface BasicItem {
    case: string;
    image: string;
    name: string;
    rarity: number;
    _id: string;
    uniqueId: string;
    baseValue?: number;
    sellValue?: number;
    rollId?: string;
}

export interface Case {
    _id: string;
    title: string;
    price: number;
    image: string;
    items: BasicItem[];
}