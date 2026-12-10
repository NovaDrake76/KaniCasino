process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const request = require("supertest");
const { setupDb, clearDb, teardownDb } = require("./db");
const { makeApp, tokenFor, uniqueSuffix } = require("./helpers");

const User = require("../../models/User");
const Transaction = require("../../models/Transaction");
const pot = require("../../utils/pot");
const xmas = require("../../utils/xmas");
const { TX } = require("../../utils/economy");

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

const minutes = (n) => n * 60000;

const makeUser = (fields = {}) => {
  const s = uniqueSuffix();
  return User.create({
    username: `Nova ${s}`,
    slug: `nova-${s}`,
    email: `u${s}@k.co`,
    betaFlags: ["daisu"],
    walletBalance: 0,
    ...fields,
  });
};

// a pot that has been filling for this many minutes
const fillingFor = (mins) => new Date(Date.now() - minutes(mins) + pot.CYCLE_MS);
// the event started this many days ago, an hour into that day so a slow run never crosses into the next one
const startedDaysAgo = (days) => {
  process.env.XMAS_START = new Date(Date.now() - days * xmas.DAY_MS - minutes(60)).toISOString();
};

const status = (user) => request(app).get("/daisu/status").set("Authorization", `Bearer ${tokenFor(user)}`);
const claim = (user) => request(app).post("/daisu/claim").set("Authorization", `Bearer ${tokenFor(user)}`);
const bonusRow = async (user) => Transaction.findOne({ userId: user._id, type: TX.BONUS }).lean();

describe("the christmas pot", () => {
  it.each([
    [3, 0.25, 1250],
    [10, 0.5, 1500],
    [17, 1, 2000],
  ])("on day %i adds %d to a full pot and pays %i", async (days, rate, paid) => {
    startedDaysAgo(days);
    const user = await makeUser({ level: 0, bonusAmount: 1000, nextBonus: fillingFor(60) });

    const read = await status(user);
    expect(read.body.full).toBe(paid);
    expect(read.body.amount).toBe(paid);
    expect(read.body.event).toMatchObject({ key: "xmas", rate, endsAt: xmas.endAt().toISOString() });

    const res = await claim(user);

    expect(res.status).toBe(200);
    expect(res.body.amount).toBe(paid);
    expect(res.body.credit).toBe(paid / 10);
    expect(res.body.walletBalance).toBe(paid);
    expect(res.body.status.event.rate).toBe(rate);
    const after = await User.findById(user._id).lean();
    expect(after.walletBalance).toBe(paid);
    // the stored size stays the level's, so the event ends by itself
    expect(after.bonusAmount).toBe(pot.fullAmount(0));
    expect((await bonusRow(user)).meta).toEqual({ fill: 1, event: { key: "xmas", rate } });
  });

  it("pays an early take on the bigger pot at the click rate, and counts the pick against it", async () => {
    startedDaysAgo(10);
    const user = await makeUser({ level: 40, bonusAmount: 1000, nextBonus: fillingFor(4), potCycleClaimed: 300 });

    const read = await status(user);
    expect(read.body.pickProgress).toBeCloseTo(300 / 1500);
    expect(read.body.amount).toBe(pot.payout(1500, read.body.fill));

    const res = await claim(user);

    expect(res.body.amount).toBeGreaterThan(660);
    expect(res.body.amount).toBeLessThan(690);
    expect(res.body.pickChanged).toBe(false);
    const after = await User.findById(user._id).lean();
    expect(after.potCycleClaimed).toBe(300 + res.body.amount);
  });

  it("moves the pick on after the bigger pot's worth, not the stored one", async () => {
    startedDaysAgo(17);
    const user = await makeUser({ level: 0, bonusAmount: 1000, nextBonus: fillingFor(4), potCycleClaimed: 1000 });

    const res = await claim(user);

    expect(res.body.amount).toBeLessThan(1000);
    expect(res.body.pickChanged).toBe(false);
    expect((await User.findById(user._id).lean()).potCycleClaimed).toBe(1000 + res.body.amount);
  });

  it("still pays two requests that land together once", async () => {
    startedDaysAgo(17);
    const user = await makeUser({ bonusAmount: 500, nextBonus: fillingFor(60) });

    const [a, b] = await Promise.all([claim(user), claim(user)]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await User.findById(user._id).lean()).walletBalance).toBe(1000);
    expect(await Transaction.countDocuments({ userId: user._id, type: TX.BONUS })).toBe(1);
  });

  it("says a just-taken pot fills a little sooner", async () => {
    startedDaysAgo(17);
    const user = await makeUser({ bonusAmount: 100, nextBonus: fillingFor(0) });

    const res = await claim(user);

    expect(res.status).toBe(400);
    expect(res.body.reason).toBe("empty");
    expect(Date.parse(res.body.readyAt)).toBe(pot.readyAt(user.nextBonus, 200).getTime());
  });

  it("pays the plain pot and says nothing of an event while XMAS_START is unset", async () => {
    delete process.env.XMAS_START;
    const user = await makeUser({ level: 0, bonusAmount: 1000, nextBonus: fillingFor(60) });

    expect((await status(user)).body.event).toBeNull();
    const res = await claim(user);

    expect(res.body.amount).toBe(1000);
    expect(res.body.status.event).toBeNull();
    expect((await bonusRow(user)).meta).toEqual({ fill: 1 });
  });

  it("is over from day 21 on", async () => {
    startedDaysAgo(21);
    const user = await makeUser({ level: 0, bonusAmount: 1000, nextBonus: fillingFor(60) });

    const read = await status(user);
    expect(read.body.full).toBe(1000);
    expect(read.body.event).toBeNull();
    const res = await claim(user);

    expect(res.body.amount).toBe(1000);
    expect((await bonusRow(user)).meta).toEqual({ fill: 1 });
  });

  it("pays the old bonus button the same way, for an account outside her", async () => {
    startedDaysAgo(10);
    const user = await makeUser({ betaFlags: [], level: 0, bonusAmount: 200, nextBonus: new Date(Date.now() - 1000) });

    const res = await request(app).post("/users/claimBonus").set("Authorization", `Bearer ${tokenFor(user)}`);

    expect(res.status).toBe(200);
    expect(res.body.value).toBe(300);
    const after = await User.findById(user._id).lean();
    expect(after.walletBalance).toBe(300);
    expect(after.bonusAmount).toBe(200);
    expect((await bonusRow(user)).meta).toEqual({ event: { key: "xmas", rate: 0.5 } });
  });
});
