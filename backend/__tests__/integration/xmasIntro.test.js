process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const request = require("supertest");
const { setupDb, clearDb, teardownDb } = require("./db");
const { makeApp, tokenFor, uniqueSuffix } = require("./helpers");

const User = require("../../models/User");
const xmas = require("../../utils/xmas");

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

const makeUser = (fields = {}) => {
  const s = uniqueSuffix();
  return User.create({ username: `Ivy ${s}`, slug: `ivy-${s}`, email: `i${s}@k.co`, password: "x", level: 15, betaFlags: ["daisu"], ...fields });
};

const running = () => {
  process.env.XMAS_START = new Date(Date.now() - 2 * xmas.DAY_MS).toISOString();
};

const as = (user, req) => req.set("Authorization", `Bearer ${tokenFor(user)}`);
const introOf = async (user) => (await as(user, request(app).get("/users/me"))).body.intro;
const markSeen = (user, key = xmas.INTRO) => as(user, request(app).post("/daisu/intro")).send({ key });

describe("her christmas intro", () => {
  it("is due for a player of level 15 while the event runs, and not for one of level 14", async () => {
    running();

    expect(await introOf(await makeUser({ level: 15 }))).toBe("xmas2026");
    expect(await introOf(await makeUser({ level: 60 }))).toBe("xmas2026");
    expect(await introOf(await makeUser({ level: 14 }))).toBeNull();
  });

  it("is not due with the event off, over, or for an account outside her beta", async () => {
    const user = await makeUser();

    expect(await introOf(user)).toBeNull();
    process.env.XMAS_START = new Date(Date.now() - 21 * xmas.DAY_MS - 60000).toISOString();
    expect(await introOf(user)).toBeNull();
    running();
    expect(await introOf(await makeUser({ betaFlags: [] }))).toBeNull();
  });

  it("is shown once per account: closing it marks it seen for good", async () => {
    running();
    const user = await makeUser();

    const res = await markSeen(user);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ seen: "xmas2026" });
    expect(await introOf(user)).toBeNull();
    // a second close from another tab adds nothing
    await markSeen(user);
    expect((await User.findById(user._id).lean()).seenIntros).toEqual(["xmas2026"]);
  });

  it("stays seen for an account that saw it, and refuses an intro it does not know", async () => {
    running();
    const seen = await makeUser({ seenIntros: ["xmas2026"] });
    const user = await makeUser();

    expect(await introOf(seen)).toBeNull();
    expect((await markSeen(user, "easter")).status).toBe(400);
    expect((await User.findById(user._id).lean()).seenIntros).toEqual([]);
    expect((await as(await makeUser({ betaFlags: [] }), request(app).post("/daisu/intro")).send({ key: xmas.INTRO })).status).toBe(403);
  });
});
