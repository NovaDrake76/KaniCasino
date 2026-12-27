// how often the boosts are looked at, so one that lapses or lands is noticed within this long. each look is one request to discord
const LOOK_MS = 15 * 60 * 1000;

let seen = "";

// what the server's boosts give it right now, read fresh because discord never tells a bot that one ran out. the tag is a perk
// the owner spends boosts on or not, so it comes from the server's features and is never worked out from the count
async function perksOf(guild) {
  const fresh = await guild.fetch();
  const perks = { boosts: fresh.premiumSubscriptionCount || 0, tag: fresh.features.includes("GUILD_TAGS") };
  const line = `${perks.boosts} boosts, server tag ${perks.tag ? "on" : "off"}`;
  if (line !== seen) console.log(`bot: ${line}`);
  seen = line;
  return perks;
}

module.exports = { LOOK_MS, perksOf };
