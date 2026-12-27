process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
process.env.DISCORD_BOT_SECRET = "bot-secret-for-tests";

const request = require("supertest");
const { setupDb, clearDb, teardownDb } = require("./db");
const { makeApp, uniqueSuffix } = require("./helpers");

const User = require("../../models/User");
const Raffle = require("../../models/Raffle");
const Transaction = require("../../models/Transaction");
const raffle = require("../../utils/raffle");
const { TX } = require("../../utils/economy");
const { MINT } = require("../../utils/accounts");

let app;
let nextId = 100000000000000000n;

beforeAll(async () => {
  await setupDb();
  await Raffle.syncIndexes();
  app = makeApp();
});
afterEach(clearDb);
afterAll(teardownDb);

const HOUR = 3600000;
const makeUser = (fields = {}) => {
  const s = uniqueSuffix();
  return User.create({ username: `Rio ${s}`, slug: `rio-${s}`, email: `r${s}@k.co`, walletBalance: 100, discordId: String(nextId++), ...fields });
};
const post = (path, body) => request(app).post(`/discord/raffle/${path}`).set("x-bot-secret", process.env.DISCORD_BOT_SECRET).send(body);
const walletOf = async (user) => (await User.findById(user._id).lean()).walletBalance;
// a raffle whose draw hour has passed, with these players in it
const closed = (users, { daysAgo = 0, ...fields } = {}) => {
  const closesAt = new Date(Date.now() - 1000 - daysAgo * 24 * HOUR);
  return Raffle.create({ day: closesAt.toISOString().slice(0, 10), amount: 5000, closesAt, entrants: users.map((u) => u.discordId), ...fields });
};
const wonBy = (user, daysAgo) =>
  closed([user], { daysAgo, settledAt: new Date(), winner: { userId: user._id, discordId: user.discordId, username: user.username } });
const draw = (r, users) => post("draw", { raffleId: String(r._id), tagged: users.map((u) => u.discordId) });

describe("opening the daily raffle", () => {
  it("only answers the bot", async () => {
    expect((await request(app).post("/discord/raffle/open")).status).toBe(403);
    expect((await request(app).get("/discord/raffle")).status).toBe(403);
  });

  it("opens one at a time, on the server's terms", async () => {
    const first = await post("open", { amount: 999999 });
    const again = await post("open");

    expect(first.status).toBe(201);
    expect(first.body.amount).toBe(5000);
    expect(new Date(first.body.closesAt).getUTCHours()).toBe(18);
    expect(again.status).toBe(409);
    expect(await Raffle.countDocuments()).toBe(1);
  });

  it("closes at the next draw hour, and never after only a few hours", async () => {
    const onTime = await raffle.open(new Date("2026-12-15T18:00:01Z"));
    expect(onTime.body.closesAt.toISOString()).toBe("2026-12-16T18:00:00.000Z");
    await Raffle.deleteMany({});
    const late = await raffle.open(new Date("2026-12-16T15:00:00Z"));
    expect(late.body.closesAt.toISOString()).toBe("2026-12-17T18:00:00.000Z");
  });
});

describe("entering", () => {
  const openOne = async () => (await post("open")).body.id;

  it("takes a linked player once", async () => {
    const id = await openOne();
    const user = await makeUser();
    const first = await post("enter", { raffleId: id, discordId: user.discordId });
    const again = await post("enter", { raffleId: id, discordId: user.discordId });

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ entered: true, resting: false });
    expect(again.body.reason).toBe("already");
    expect((await Raffle.findById(id).lean()).entrants).toEqual([user.discordId]);
  });

  it("refuses the unlinked, the limited, and a raffle that has closed", async () => {
    const id = await openOne();
    const limited = await makeUser({ limited: { at: new Date(), reason: "alts" } });
    const user = await makeUser();

    expect((await post("enter", { raffleId: id, discordId: "999999999999999999" })).body.reason).toBe("notLinked");
    expect((await post("enter", { raffleId: id, discordId: limited.discordId })).body.reason).toBe("limited");
    await Raffle.updateOne({ _id: id }, { closesAt: new Date(Date.now() - 1000) });
    expect((await post("enter", { raffleId: id, discordId: user.discordId })).body.reason).toBe("closed");
  });

  it("tells a recent winner they are resting", async () => {
    const user = await makeUser();
    await wonBy(user, 1);
    const id = await openOne();
    expect((await post("enter", { raffleId: id, discordId: user.discordId })).body.resting).toBe(true);
  });
});

describe("drawing", () => {
  it("pays one entrant wearing the tag, from the mint, and only once", async () => {
    const [tagged, bare] = [await makeUser(), await makeUser()];
    const outsider = await makeUser();
    const r = await closed([tagged, bare]);

    const [a, b] = await Promise.all([draw(r, [tagged, outsider]), draw(r, [tagged, outsider])]);
    const again = await draw(r, [bare]);

    for (const res of [a, b, again]) {
      expect(res.status).toBe(200);
      expect(res.body.winner).toEqual({ discordId: tagged.discordId, username: tagged.username });
    }
    expect(await walletOf(tagged)).toBe(5100);
    expect(await walletOf(bare)).toBe(100);
    const rows = await Transaction.find({ type: TX.RAFFLE }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 5000, direction: "credit" });
    expect(String(rows[0].counterparty)).toBe(String(MINT));
  });

  it("does not draw before the hour", async () => {
    const user = await makeUser();
    const r = await closed([user], { closesAt: new Date(Date.now() + HOUR) });
    expect((await draw(r, [user])).status).toBe(409);
    expect(await walletOf(user)).toBe(100);
  });

  it("settles with no winner when nobody qualifies", async () => {
    const limited = await makeUser({ limited: { at: new Date(), reason: "alts" } });
    const r = await closed([limited]);
    const res = await draw(r, [limited]);
    expect(res.body.winner).toBeNull();
    expect(res.body.settledAt).toBeTruthy();
    expect(await Transaction.countDocuments({ type: TX.RAFFLE })).toBe(0);
  });

  it("rests the winners of the last three raffles while somebody else is in", async () => {
    const [recent, old, third] = [await makeUser(), await makeUser(), await makeUser()];
    await wonBy(old, 4);
    await wonBy(third, 3);
    await wonBy(recent, 2);
    await wonBy(recent, 1);
    const r = await closed([recent, third, old]);
    expect((await draw(r, [recent, third, old])).body.winner.discordId).toBe(old.discordId);
  });

  it("lets a resting winner have it when they are the only one left", async () => {
    const user = await makeUser();
    await wonBy(user, 1);
    const r = await closed([user]);
    expect((await draw(r, [user])).body.winner.discordId).toBe(user.discordId);
  });
});

describe("taking back a raffle nobody can enter", () => {
  it("drops an empty one and frees its day for the next", async () => {
    const id = (await post("open")).body.id;
    expect((await post("cancel", { raffleId: id })).status).toBe(200);
    expect(await Raffle.countDocuments()).toBe(0);

    const user = await makeUser();
    expect((await post("enter", { raffleId: id, discordId: user.discordId })).body.reason).toBe("closed");
    expect((await post("open")).status).toBe(201);
  });

  it("never touches one with an entry or one already drawn", async () => {
    const user = await makeUser();
    const id = (await post("open")).body.id;
    await post("enter", { raffleId: id, discordId: user.discordId });
    const drawn = await closed([], { daysAgo: 1, settledAt: new Date() });

    expect((await post("cancel", { raffleId: id })).status).toBe(409);
    expect((await post("cancel", { raffleId: String(drawn._id) })).status).toBe(409);
    expect((await post("cancel", {})).status).toBe(400);
    expect((await request(app).post("/discord/raffle/cancel").send({ raffleId: id })).status).toBe(403);
    expect(await Raffle.countDocuments()).toBe(2);
  });
});

it("remembers which posts are up", async () => {
  const id = (await post("open")).body.id;
  await post("posted", { raffleId: id, messageId: "123456789012345678" });
  const read = () => request(app).get("/discord/raffle").set("x-bot-secret", process.env.DISCORD_BOT_SECRET);
  expect((await read()).body.raffle).toMatchObject({ id, messageId: "123456789012345678", announcedAt: null });
  await post("posted", { raffleId: id });
  expect((await read()).body.raffle.announcedAt).toBeTruthy();
});
