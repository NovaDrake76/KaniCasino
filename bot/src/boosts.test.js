const test = require("node:test");
const assert = require("node:assert");
const { perksOf } = require("./boosts");

const guild = (data) => ({ premiumSubscriptionCount: 99, features: ["GUILD_TAGS"], fetch: async () => data });

test("the boosts and the tag come from a fresh read, never from what the bot remembers", async () => {
  assert.deepStrictEqual(await perksOf(guild({ premiumSubscriptionCount: 4, features: ["COMMUNITY"] })), { boosts: 4, tag: false });
  // the count says nothing about the tag: the owner chooses which perk the boosts go to
  assert.deepStrictEqual(await perksOf(guild({ premiumSubscriptionCount: 4, features: ["COMMUNITY", "GUILD_TAGS"] })), { boosts: 4, tag: true });
  assert.deepStrictEqual(await perksOf(guild({ premiumSubscriptionCount: null, features: [] })), { boosts: 0, tag: false });
});
