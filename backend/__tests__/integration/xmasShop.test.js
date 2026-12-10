process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const request = require("supertest");
const { setupDb, clearDb, teardownDb } = require("./db");
const { makeApp, tokenFor, uniqueSuffix } = require("./helpers");

const User = require("../../models/User");
const Transaction = require("../../models/Transaction");
const xmas = require("../../utils/xmas");
const { ITEMS, EVENT_ITEMS, boostsOf } = require("../../utils/shopCatalog");
const { chargeUser, TX } = require("../../utils/economy");
const { xpMultiplier } = require("../../utils/xpCurve");

let app;

beforeAll(async () => {
  await setupDb();
  app = makeApp();
});
afterEach(async () => {
  process.env.XMAS_START = "";
  await clearDb();
});
afterAll(teardownDb);

const DECORATIONS = ["xmasBauble", "xmasWreath", "xmasStar"];

const makeUser = (fields = {}) => {
  const s = uniqueSuffix();
  return User.create({
    username: `Holly ${s}`,
    slug: `holly-${s}`,
    email: `h${s}@k.co`,
    password: "x",
    walletBalance: 1000000,
    level: 1,
    betaFlags: ["daisu"],
    ...fields,
  });
};
const holding = (keys, fields = {}) => makeUser({ unlocks: keys.map((key) => ({ key, via: "bought", at: new Date() })), ...fields });

const running = () => {
  process.env.XMAS_START = new Date(Date.now() - 3 * xmas.DAY_MS).toISOString();
};
const over = () => {
  process.env.XMAS_START = new Date(Date.now() - 22 * xmas.DAY_MS).toISOString();
};

const as = (user, req) => req.set("Authorization", `Bearer ${tokenFor(user)}`);
const shopOf = (user) => as(user, request(app).get("/daisu/shop"));
const buy = (user, key) => as(user, request(app).post(`/daisu/shop/${key}/buy`));
const keys = (body) => body.items.map((i) => i.key);

describe("the christmas decorations in her shop", () => {
  it("sells all three to a level 1 player while the event runs, off the ladder", async () => {
    running();
    const user = await makeUser();

    const res = await shopOf(user);

    expect(keys(res.body).slice(0, 3)).toEqual(DECORATIONS);
    expect(res.body.items.find((i) => i.key === "xmasStar")).toMatchObject({ kind: "boost", price: 250000, level: 0, xp: 0.09, event: "xmas", owned: false });
    // the ladder behind them is the one a player sees with no event at all
    expect(keys(res.body).slice(3)).toEqual(["luckyPencil", "spyglass", "diceCharm", "pocketNotebook", "slotsCharm", "readingLamp", "coinflipCharm", "coffeeMug"]);
    expect(res.body.hidden).toBe(ITEMS.length - 8);

    const bought = await buy(user, "xmasWreath");

    expect(bought.status).toBe(200);
    expect(bought.body).toMatchObject({ bought: true, key: "xmasWreath", walletBalance: 900000, xpBoost: { all: 1.05 } });
    const rows = await Transaction.find({ userId: user._id, type: TX.SHOP_PURCHASE }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "debit", amount: 100000, balanceAfter: 900000, meta: { unlock: "xmasWreath" } });
    // buying one moves nothing on the ladder: the same eight are ahead
    expect(bought.body.shop.hidden).toBe(ITEMS.length - 8);
  });

  it("sells each once, and charges once when purchases land together", async () => {
    running();
    const user = await makeUser({ walletBalance: 30000 });

    const results = await Promise.all([buy(user, "xmasBauble"), buy(user, "xmasBauble"), buy(user, "xmasBauble")]);

    expect(results.filter((r) => r.body.bought)).toHaveLength(1);
    expect((await User.findById(user._id).lean()).walletBalance).toBe(5000);
    expect((await buy(user, "xmasBauble")).body).toMatchObject({ bought: false, alreadyOwned: true });
    expect((await buy(user, "xmasWreath")).body.reason).toBe("funds");
  });

  it("will not sell them before the event, after it, or with no event set, and shows them to nobody who does not hold one", async () => {
    const user = await makeUser();

    for (const when of [() => (process.env.XMAS_START = ""), over, () => (process.env.XMAS_START = new Date(Date.now() + xmas.DAY_MS).toISOString())]) {
      when();
      expect(keys((await shopOf(user)).body).some((k) => DECORATIONS.includes(k))).toBe(false);
      const refused = await buy(user, "xmasStar");
      expect(refused.status).toBe(404);
    }
    expect(await Transaction.countDocuments({ userId: user._id })).toBe(0);
    expect((await User.findById(user._id).lean()).walletBalance).toBe(1000000);
  });

  it("keeps what was bought on the owner's shelf and in their xp after the event, and sells nothing more", async () => {
    running();
    const user = await makeUser({ level: 2 });
    await buy(user, "xmasBauble");
    await buy(user, "xmasStar");

    over();
    const res = await shopOf(user);

    const shown = res.body.items.filter((i) => i.event);
    expect(shown.map((i) => [i.key, i.owned])).toEqual([["xmasBauble", true], ["xmasStar", true]]);
    expect(res.body.xpBoost).toEqual({ all: 1.1 });
    expect((await buy(user, "xmasWreath")).status).toBe(404);
    expect((await buy(user, "xmasStar")).body).toMatchObject({ bought: false, alreadyOwned: true });

    // a ladder purchase after the event rewrites the multipliers from everything held, decorations included
    const pencil = await buy(user, "luckyPencil");
    expect(pencil.body.xpBoost).toEqual({ all: 1.15 });
    expect((await User.findById(user._id).lean()).xpBoost).toEqual({ all: 1.15 });
    expect((await as(user, request(app).get("/users/me"))).body.unlocks).toEqual(["xmasBauble", "xmasStar", "luckyPencil"]);
  });

  it("adds them to every game's xp, one with another and with the boosts already held", async () => {
    running();
    const user = await holding(["luckyPencil"], { unlocksCheckedAt: new Date(), xpBoost: { all: 1.05 } });
    for (const key of DECORATIONS) expect((await buy(user, key)).body.bought).toBe(true);

    const after = await User.findById(user._id).lean();
    expect(after.xpBoost).toEqual({ all: 1.2 });

    over();
    await chargeUser(user._id, 100, { type: TX.DICE_BET });
    await chargeUser(user._id, 100, { type: TX.CRASH_BET });
    // 100 K₽ is 500 xp before any boost, times 1.2 on each game
    expect((await User.findById(user._id).lean()).xp).toBe(600 + 600);
  });

  it("raises the most a player can hold to 5.65 on every game, 5.9 on a charmed one", () => {
    const everything = [...ITEMS, ...EVENT_ITEMS].map((i) => i.key);
    const boost = boostsOf(everything);
    expect(boost.all).toBe(5.65);
    expect(xpMultiplier(boost, "dice")).toBeCloseTo(5.9);
    expect(boostsOf(DECORATIONS)).toEqual({ all: 1.15 });
  });
});
