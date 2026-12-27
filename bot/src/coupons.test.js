const test = require("node:test");
const assert = require("node:assert");
const api = require("./api");
const { nextDropAt, windowOf, partEnd, look } = require("./coupons");
const { couponMessage } = require("./embeds");

const HOUR = 60 * 60 * 1000;
const at = (iso) => Date.parse(iso);

test("a drop lands inside today's window while there is room, and tomorrow's once it has passed", () => {
  const hours = { from: 12, to: 23 };
  assert.strictEqual(nextDropAt(at("2026-10-27T08:00:00Z"), () => 0, hours), at("2026-10-27T12:00:00Z"));
  assert.strictEqual(nextDropAt(at("2026-10-27T08:00:00Z"), () => 0.999999, hours) < at("2026-10-27T23:00:00Z"), true);
  assert.strictEqual(nextDropAt(at("2026-10-27T15:30:00Z"), () => 0, hours), at("2026-10-27T15:30:00Z"));
  assert.strictEqual(nextDropAt(at("2026-10-27T23:30:00Z"), () => 0, hours), at("2026-10-28T12:00:00Z"));
  for (let i = 0; i < 200; i++) {
    const when = nextDropAt(at("2026-10-28T00:00:00Z"), Math.random, hours);
    assert.ok(when >= at("2026-10-28T12:00:00Z") && when < at("2026-10-28T12:00:00Z") + 11 * HOUR);
  }
});

test("two drops a day land one in each half of the window", () => {
  const hours = { from: 12, to: 23 };
  const half = at("2026-12-08T17:30:00Z");
  assert.strictEqual(nextDropAt(at("2026-12-08T08:00:00Z"), () => 0, hours, 2), at("2026-12-08T12:00:00Z"));
  assert.ok(nextDropAt(at("2026-12-08T08:00:00Z"), () => 0.999999, hours, 2) < half);
  assert.strictEqual(nextDropAt(at("2026-12-08T16:00:00Z"), () => 0, hours, 2), at("2026-12-08T16:00:00Z"));
  // after the first drop the next one waits for the second half, and after that for tomorrow
  assert.strictEqual(partEnd(at("2026-12-08T13:10:00Z"), hours, 2), half);
  assert.strictEqual(nextDropAt(partEnd(at("2026-12-08T13:10:00Z"), hours, 2), () => 0, hours, 2), half);
  assert.strictEqual(nextDropAt(partEnd(at("2026-12-08T20:00:00Z"), hours, 2), () => 0, hours, 2), at("2026-12-09T12:00:00Z"));
  assert.strictEqual(nextDropAt(partEnd(at("2026-12-08T23:40:00Z"), hours, 2), () => 0, hours, 2), at("2026-12-09T12:00:00Z"));
  for (let i = 0; i < 200; i++) {
    const first = nextDropAt(at("2026-12-09T00:00:00Z"), Math.random, hours, 2);
    const second = nextDropAt(partEnd(first, hours, 2), Math.random, hours, 2);
    assert.ok(first >= at("2026-12-09T12:00:00Z") && first < at("2026-12-09T17:30:00Z"));
    assert.ok(second >= at("2026-12-09T17:30:00Z") && second < at("2026-12-09T23:00:00Z"));
  }
});

test("one drop a day keeps the old schedule: after a drop, tomorrow's window", () => {
  const hours = { from: 12, to: 23 };
  assert.strictEqual(nextDropAt(partEnd(at("2026-12-08T13:10:00Z"), hours, 1), () => 0, hours, 1), at("2026-12-09T12:00:00Z"));
});

// a server with this many boosts, and a site that answers the way the real one does
function world(boosts) {
  const w = { boosts, asked: [], sent: [], fail: null };
  w.channel = {
    guild: { fetch: async () => ({ premiumSubscriptionCount: w.boosts, features: [] }) },
    send: async (message) => w.sent.push(message),
  };
  api.couponTerms = async (n) => ({ perDay: n >= 3 ? 2 : n >= 1 ? 1 : 0 });
  api.dropCoupon = async (n) => {
    w.asked.push(n);
    if (w.fail) throw w.fail;
    return { code: "K7QX9MPLA2", amount: 1000, expiresAt: "2026-12-27T17:00:00Z" };
  };
  w.look = (plan, iso, random = () => 0) => look(w.channel, plan, { now: at(iso), random });
  return w;
}

test("a boost that lapses or lands replans the day at the next look", async () => {
  const w = world(3);
  const three = await w.look(null, "2026-12-27T08:00:00Z");
  assert.deepStrictEqual(three, { perDay: 2, at: at("2026-12-27T12:00:00Z"), tries: 0 });
  // a fourth boost buys no more drops, so the plan stands
  w.boosts = 4;
  assert.strictEqual(await w.look(three, "2026-12-27T09:00:00Z"), three);

  w.boosts = 1;
  const one = await w.look(three, "2026-12-27T09:15:00Z", () => 0.999999);
  assert.strictEqual(one.perDay, 1);
  assert.ok(one.at > at("2026-12-27T22:59:00Z"), "one drop has the whole window");

  w.boosts = 0;
  const none = await w.look(one, "2026-12-27T14:00:00Z");
  assert.strictEqual(none.at, Infinity);
  assert.strictEqual(await w.look(none, "2026-12-28T14:00:00Z"), none);

  w.boosts = 1;
  assert.strictEqual((await w.look(none, "2026-12-28T14:15:00Z")).at, at("2026-12-28T14:16:00Z"));
  assert.deepStrictEqual(w.asked, [], "a replan drops nothing by itself");
});

test("a due drop tells the site the boosts there are now, then waits for the next part", async () => {
  const w = world(3);
  const plan = { perDay: 2, at: at("2026-12-27T14:00:00Z"), tries: 0 };
  w.boosts = 5;
  const next = await w.look(plan, "2026-12-27T14:00:01Z");
  assert.deepStrictEqual(w.asked, [5]);
  assert.strictEqual(w.sent.length, 1);
  assert.strictEqual(next.at, at("2026-12-27T17:30:00Z"));
});

test("a drop that fails is tried again three times, one already out is not", async () => {
  const w = world(1);
  w.fail = new Error("fetch failed");
  let plan = { perDay: 1, at: at("2026-12-27T14:00:00Z"), tries: 0 };
  for (const [when, then] of [["14:00", "14:15"], ["14:15", "14:30"], ["14:30", "14:45"]]) {
    plan = await w.look(plan, `2026-12-27T${when}:00Z`);
    assert.strictEqual(plan.at, at(`2026-12-27T${then}:00Z`));
  }
  plan = await w.look(plan, "2026-12-27T14:45:00Z");
  assert.deepStrictEqual(plan, { perDay: 1, at: at("2026-12-28T12:00:00Z"), tries: 0 });

  w.fail = Object.assign(new Error("already out"), { status: 409 });
  plan = await w.look({ perDay: 1, at: at("2026-12-28T12:00:00Z"), tries: 0 }, "2026-12-28T12:00:00Z");
  assert.strictEqual(plan.at, at("2026-12-29T12:00:00Z"));
  assert.strictEqual(w.sent.length, 0);
});

test("a drop missed by hours is not made up in the middle of the night", async () => {
  const w = world(1);
  const next = await w.look({ perDay: 1, at: at("2026-12-27T22:50:00Z"), tries: 0 }, "2026-12-28T03:00:00Z");
  assert.deepStrictEqual(w.asked, []);
  assert.strictEqual(next.at, at("2026-12-28T12:00:00Z"));
});

test("a window that makes no sense falls back to the default", () => {
  assert.deepStrictEqual(windowOf("18-6"), { from: 12, to: 23 });
  assert.deepStrictEqual(windowOf("nonsense"), { from: 12, to: 23 });
  assert.deepStrictEqual(windowOf("0-24"), { from: 0, to: 24 });
});

test("the coupon post prints the code and links straight to it", () => {
  const msg = couponMessage({ code: "K7QX9MPLA2", amount: 500, maxRedemptions: 25, expiresAt: "2026-10-27T13:00:00Z" });
  const embed = msg.embeds[0].toJSON();
  const button = msg.components[0].toJSON().components[0];
  assert.match(embed.description, /\*\*K7QX9MPLA2\*\*/);
  assert.match(embed.description, /<t:1793106000:R>/);
  assert.doesNotMatch(embed.description, /verified|once per account|first|players/);
  assert.strictEqual(button.url, "https://kanicasino.com/coupon/K7QX9MPLA2");
});

test("daisu opens the drop with one of her lines, every blank filled", () => {
  const { COUPON_LINES } = require("./couponLines");
  const drop = { code: "K7QX9MPLA2", amount: 25000, maxRedemptions: 5, expiresAt: "2026-10-27T13:00:00Z" };
  const said = COUPON_LINES.map((_, i) => couponMessage(drop, { random: () => i / COUPON_LINES.length, role: "" }).content);
  assert.strictEqual(new Set(said).size, COUPON_LINES.length);
  for (const line of said) assert.doesNotMatch(line, /[{}]/);
  for (const line of said) assert.doesNotMatch(line, /5/);
  assert.ok(said.includes("I found 25,000 K₽ under the jar. Fastest hands get it, go."));
});

test("a drop pings the fans' role and nothing else, and no role means no ping", () => {
  const drop = { code: "K7QX9MPLA2", amount: 1000, maxRedemptions: 25, expiresAt: "2026-10-27T13:00:00Z" };
  const pinged = couponMessage(drop, { random: () => 0, role: "1565679546005590058" });
  assert.ok(pinged.content.startsWith("<@&1565679546005590058> "));
  assert.deepStrictEqual(pinged.allowedMentions, { roles: ["1565679546005590058"] });

  const quiet = couponMessage(drop, { random: () => 0, role: "" });
  assert.doesNotMatch(quiet.content, /<@&/);
  assert.deepStrictEqual(quiet.allowedMentions, { roles: [] });
});
