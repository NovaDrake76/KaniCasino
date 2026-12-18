const test = require("node:test");
const assert = require("node:assert");
const api = require("./api");
const { turn, pressed, wearsTag, wearing } = require("./raffle");
const { raffleMessage, raffleResultMessage, HOST } = require("./embeds");

const GUILD = "907336089797267496";
const NOW = Date.parse("2026-12-15T18:00:01Z");
const TODAY = "2026-12-15T18:00:00.000Z";
const TOMORROW = "2026-12-16T18:00:00.000Z";
const tag = (guild = GUILD, on = true) => ({ primaryGuild: { identityGuildId: guild, identityEnabled: on, tag: "KANI" } });

// members: discord id -> user, or an error to throw
function fakeChannel(members = {}) {
  const sent = [];
  const edited = [];
  return {
    sent,
    edited,
    guild: {
      id: GUILD,
      members: {
        fetch: async ({ user, force }) => {
          assert.strictEqual(force, true, "the cached tag can be stale");
          if (members[user] instanceof Error) throw members[user];
          return { user: members[user] };
        },
      },
    },
    send: async (message) => (sent.push(message), { id: `m${sent.length}` }),
    messages: { edit: async (id, message) => edited.push([id, message]) },
  };
}

function fakeSite(raffle) {
  const calls = [];
  const opened = { id: "r2", amount: 5000, closesAt: TOMORROW, entrants: [] };
  api.raffle = async () => ({ raffle, nextAt: TODAY });
  api.raffleOpen = async () => (calls.push(["open"]), opened);
  api.raffleDraw = async (id, ids) => {
    calls.push(["draw", id, ids]);
    return { ...raffle, settledAt: TODAY, winner: ids.length ? { discordId: ids[0], username: "Rio" } : null };
  };
  api.rafflePosted = async (id, messageId) => calls.push(["posted", id, messageId]);
  return calls;
}

const error = (code) => Object.assign(new Error("discord"), { code });
const base = { id: "r1", amount: 5000, closesAt: TODAY, entrants: ["1", "2", "3"], messageId: "m0", settledAt: null, announcedAt: null };

test("only our own tag, switched on, counts", () => {
  assert.ok(wearsTag(tag(), GUILD));
  assert.ok(!wearsTag(tag("1"), GUILD));
  assert.ok(!wearsTag(tag(GUILD, false), GUILD));
  assert.ok(!wearsTag({ primaryGuild: null }, GUILD));
});

test("somebody who left is out, but a discord failure stops the draw", async () => {
  const left = fakeChannel({ 1: tag(), 2: error(10007) });
  assert.deepStrictEqual(await wearing(left.guild, ["1", "2"]), ["1"]);
  await assert.rejects(wearing(fakeChannel({ 1: error(500) }).guild, ["1"]));
});

test("the first raffle waits for the draw hour", async () => {
  const calls = fakeSite(null);
  const channel = fakeChannel();
  assert.strictEqual(await turn(channel, { now: NOW }), Date.parse(TODAY));
  assert.strictEqual(channel.sent.length, 0);
  assert.strictEqual(await turn(channel, { now: NOW, mayOpen: true }), Date.parse(TOMORROW));
  assert.deepStrictEqual(calls, [["open"], ["posted", "r2", "m1"]]);
});

test("at the hour it draws among the tagged, announces, and opens the next", async () => {
  const calls = fakeSite(base);
  const channel = fakeChannel({ 1: { primaryGuild: null }, 2: tag(), 3: error(10007) });
  assert.strictEqual(await turn(channel, { now: NOW }), Date.parse(TOMORROW));
  assert.deepStrictEqual(calls, [["draw", "r1", ["2"]], ["posted", "r1", undefined], ["open"], ["posted", "r2", "m2"]]);
  assert.strictEqual(channel.edited[0][0], "m0");
  assert.deepStrictEqual(channel.sent[0].allowedMentions, { users: ["2"] });
});

test("a draw with no winner says nothing and opens the next", async () => {
  fakeSite(base);
  const channel = fakeChannel({ 1: { primaryGuild: null }, 2: { primaryGuild: null }, 3: error(10007) });
  await turn(channel, { now: NOW });
  assert.strictEqual(channel.edited.length, 1);
  assert.strictEqual(channel.sent.length, 1);
  assert.match(channel.sent[0].content, /The raffle is open!$/);
});

test("a restart repeats nothing that is already up", async () => {
  fakeSite({ ...base, closesAt: TOMORROW });
  const channel = fakeChannel();
  assert.strictEqual(await turn(channel, { now: NOW }), Date.parse(TOMORROW));
  assert.strictEqual(channel.sent.length, 0);

  const calls = fakeSite({ ...base, settledAt: TODAY, announcedAt: TODAY });
  await turn(channel, { now: NOW });
  assert.deepStrictEqual(calls.map(([name]) => name), ["open", "posted"]);
});

test("the button says what is missing, and enters nobody without the tag", async () => {
  const press = async (user, enter) => {
    const said = [];
    let asked = 0;
    api.raffleEnter = async (...args) => (asked++, enter(...args));
    await pressed({
      customId: "raffle:r1",
      user: { id: "1" },
      guild: fakeChannel({ 1: user }).guild,
      deferReply: async () => {},
      editReply: async (message) => said.push(JSON.stringify(message.embeds[0].toJSON())),
    });
    return { text: said.join(), asked };
  };
  const refuse = (reason) => async () => {
    throw Object.assign(new Error("no"), { data: { reason } });
  };

  const bare = await press({ primaryGuild: null }, async () => ({}));
  assert.match(bare.text, /not wearing/);
  assert.strictEqual(bare.asked, 0);
  assert.match((await press(tag(), refuse("notLinked"))).text, /\/link/);
  assert.match((await press(tag(), refuse("already"))).text, /already in/);
  assert.match((await press(tag(), async () => ({ closesAt: TOMORROW, resting: false }))).text, /You're in/);
  assert.match((await press(tag(), async () => ({ closesAt: TOMORROW, resting: true }))).text, /won recently/);
});

test("every raffle post names the site and the open one carries the button", () => {
  const open = raffleMessage(base, { role: "77" });
  assert.strictEqual(open.content, "<@&77> The raffle is open!");
  assert.deepStrictEqual(open.allowedMentions, { roles: ["77"] });
  assert.deepStrictEqual(raffleMessage(base, { role: "" }).allowedMentions, { roles: [] });
  const closed = raffleMessage(base, { closed: true });
  const button = (message) => message.components[0].toJSON().components[0];
  assert.strictEqual(button(open).custom_id, "raffle:r1");
  assert.strictEqual(button(open).disabled, false);
  assert.strictEqual(button(closed).disabled, true);
  for (const m of [open, closed, raffleResultMessage({ ...base, winner: { discordId: "2", username: "a_b" } })]) {
    assert.ok(JSON.stringify(m.embeds[0].toJSON()).includes(HOST));
  }
});

test("/pings puts the role on and takes it off, and says so outside the home server", async () => {
  const { setPings } = require("./commands");
  const done = [];
  const member = (has, fail) => ({
    guild: { roles: { cache: { has: () => has } } },
    roles: {
      add: async (id) => (fail ? Promise.reject(new Error("no")) : done.push(["add", id])),
      remove: async (id) => done.push(["remove", id]),
    },
  });
  assert.match(await setPings(member(true), true, "77"), /on the list/);
  assert.match(await setPings(member(true), false, "77"), /off the list/);
  assert.deepStrictEqual(done, [["add", "77"], ["remove", "77"]]);
  assert.match(await setPings(member(false), true, "77"), /only work in the KaniCasino server/);
  assert.match(await setPings(member(true, true), true, "77"), /could not change/);
  assert.strictEqual(done.length, 2);
});
