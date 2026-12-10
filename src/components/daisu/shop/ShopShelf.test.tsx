import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ShopShelf from "./ShopShelf";
import OwnedItems from "./OwnedItems";
import BuyCard from "./BuyCard";
import type { Shop, ShopItem } from "../../../services/daisu/ShopService";

const item = (over: Partial<ShopItem>): ShopItem => ({ key: "collectionBook", kind: "unlock", price: 5000, level: 5, owned: false, via: null, ...over });

const shop = (level: number, items: ShopItem[], hidden = 4): Shop => ({ level, walletBalance: 6240, items, hidden, xpBoost: { all: 1 } });

describe("her shop shelf", () => {
  it("keeps what is for sale in sight with its state, a lock on what the level holds back, teases what is to come, and opens an item's card on a click", () => {
    const onPick = vi.fn();
    render(
      <ShopShelf
        shop={shop(6, [
          item({ key: "collectionBook" }),
          item({ key: "tradersLicense", price: 2500, owned: true, via: "history" }),
          item({ key: "chatPass", price: 9000 }),
          item({ key: "predictionPass", level: 15 }),
          item({ key: "diceCharm", kind: "charm", price: 1000, level: 3, xp: 0.25, game: "dice" }),
        ])}
        onPick={onPick}
      />
    );

    const state = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("data-state");
    expect(state(/collection book/i)).toBe("open");
    expect(state(/chat pass/i)).toBe("short");
    expect(state(/prediction pass/i)).toBe("locked");
    expect(state(/dice charm/i)).toBe("open");
    // what is held leaves the shelf for the strip under her bonus
    expect(screen.queryByRole("button", { name: /trader's license/i })).toBeNull();
    expect(screen.getByRole("button", { name: /prediction pass/i }).textContent).toMatch(/needs level 15 · you are level 6/i);
    expect(screen.getByText(/\+25% XP on every Dice bet/i)).toBeTruthy();
    expect(screen.getAllByText("???")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /prediction pass/i }));
    expect(onPick).toHaveBeenCalledWith("predictionPass");
  });

  it("shows what is held in a strip with the xp bonus it adds up to, names on request", () => {
    const held = shop(12, [
      item({ key: "luckyPencil", kind: "boost", price: 300, level: 2, xp: 0.05, owned: true, via: "bought" }),
      item({ key: "readingLamp", kind: "boost", price: 2000, level: 6, xp: 0.1, owned: true, via: "bought" }),
      item({ key: "coffeeMug", kind: "boost", price: 4000, level: 8, xp: 0.1 }),
    ]);
    held.xpBoost = { all: 1.15 };
    render(<OwnedItems shop={held} onPick={vi.fn()} />);

    expect(screen.getByText("Your items · 2")).toBeTruthy();
    expect(screen.getByText("+15% XP")).toBeTruthy();
    expect(screen.getByRole("button", { name: /lucky pencil/i }).getAttribute("data-state")).toBe("owned");
    expect(screen.queryByRole("button", { name: /coffee mug/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /show names/i }));
    // the name on the strip and in its tooltip
    expect(screen.getAllByText("Lucky Pencil")).toHaveLength(2);
    // opening below, the tip grew the room and a scrollbar came and went under the cursor
    expect(screen.getAllByRole("tooltip", { hidden: true })[0].className).toContain("bottom-[calc(100%+8px)]");
  });

  it("stands a ? in for the items still hidden, two at most, and none once everything is on the shelf", () => {
    const { unmount } = render(<ShopShelf shop={shop(6, [item({})], 1)} onPick={vi.fn()} />);
    expect(screen.getAllByText("???")).toHaveLength(1);
    unmount();

    render(<ShopShelf shop={shop(6, [item({})], 0)} onPick={vi.fn()} />);
    expect(screen.queryByText("???")).toBeNull();
  });

  it("sells the christmas decorations to a level 1 player with the line saying when the sale ends, and drops that line once one is held", () => {
    const decoration = (over: Partial<ShopItem>) => item({ kind: "boost", level: 0, event: "xmas", ...over });
    const held = shop(1, [
      decoration({ key: "xmasBauble", price: 25000, xp: 0.01 }),
      decoration({ key: "xmasWreath", price: 100000, xp: 0.05 }),
      decoration({ key: "xmasStar", price: 250000, xp: 0.09, owned: true, via: "bought" }),
    ]);
    held.walletBalance = 30000;
    held.xpBoost = { all: 1.09 };
    const { unmount } = render(<ShopShelf shop={held} onPick={vi.fn()} />);

    const bauble = screen.getByRole("button", { name: /^bauble/i });
    expect(bauble.getAttribute("data-state")).toBe("open");
    // nothing to wait for: no level is named, not even 0
    expect(bauble.getAttribute("aria-label")).toBe("Bauble, K₽ 25,000 · click to buy");
    expect(screen.getByRole("button", { name: /^wreath/i }).getAttribute("data-state")).toBe("short");
    expect(screen.getByText("+1% XP on every game. Sold until the end of the year.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^star/i })).toBeNull();
    unmount();

    render(<OwnedItems shop={held} onPick={vi.fn()} />);
    expect(screen.getByText("+9% XP")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^star/i }).getAttribute("data-state")).toBe("owned");
    expect(screen.getByText("+9% XP on every bet, for good.")).toBeTruthy();
    expect(screen.queryByText(/until the end of the year/)).toBeNull();
  });

  it("leaves the level row off the card of an item any level can buy", () => {
    const { unmount } = render(
      <BuyCard item={item({ key: "xmasBauble", kind: "boost", price: 25000, level: 0, xp: 0.01, event: "xmas" })} walletBalance={30000} level={1} buying={false} onBuy={vi.fn()} onClose={vi.fn()} />
    );
    expect(screen.queryByText("Needs")).toBeNull();
    expect(screen.getByText("+1% XP on every game. Sold until the end of the year.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /buy for/i }) as HTMLButtonElement).disabled).toBe(false);
    unmount();

    render(<BuyCard item={item({})} walletBalance={6240} level={6} buying={false} onBuy={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText("Needs")).toBeTruthy();
  });

  it("asks before buying, and will not sell what the wallet cannot cover", () => {
    const onBuy = vi.fn();
    const { unmount } = render(<BuyCard item={item({})} walletBalance={6240} level={6} buying={false} onBuy={onBuy} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /buy for/i }));
    expect(onBuy).toHaveBeenCalled();
    unmount();

    render(<BuyCard item={item({})} walletBalance={1200} level={6} buying={false} onBuy={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText(/short/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: /buy for/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// the shelf is read once when its tab opens, and the jar sits beside it: a take raises the
// wallet without another read, and a player who can now afford something must be able to buy it
describe("what the shelf prices against", () => {
  const load = vi.fn();
  vi.mock("./shopStore", async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    loadShop: () => load(),
    useShopState: () => shop(50, [item({ key: "chatPass", price: 9000 })]),
  }));

  it("follows the wallet the player is holding, not the one the shop was read with", async () => {
    const { useShop } = await import("./useShop");
    let seen: number | undefined;
    const Probe = ({ wallet }: { wallet: number }) => {
      seen = useShop({ live: false, open: false, walletBalance: wallet, onBought: () => undefined }).shop?.walletBalance;
      return null;
    };
    const { rerender } = render(<Probe wallet={6240} />);
    expect(seen).toBe(6240);
    rerender(<Probe wallet={41000} />);
    expect(seen).toBe(41000);
  });

  it("falls back to the shop's own copy when the wallet is not known yet", async () => {
    const { useShop } = await import("./useShop");
    let seen: number | undefined;
    const Probe = () => {
      seen = useShop({ live: false, open: false, onBought: () => undefined }).shop?.walletBalance;
      return null;
    };
    render(<Probe />);
    expect(seen).toBe(6240);
  });
});
