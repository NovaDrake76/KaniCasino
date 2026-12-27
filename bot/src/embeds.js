const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown } = require("discord.js");
const { couponLine } = require("./couponLines");
const { winnerLine } = require("./raffleLines");

const SITE = (process.env.SITE_URL || "https://kanicasino.com").replace(/\/$/, "");
// the domain, derived rather than typed, so a staging SITE_URL never signs itself as
// production. every message the bot sends carries it: a link button with no visible
// destination is what makes a bot look like a scam.
const HOST = SITE.replace(/^https?:\/\//, "");

// the same five the site paints items with, so a card in discord reads as the same object
const RARITY = {
  "1": 0x4b69ff,
  "2": 0x8847ff,
  "3": 0xd32ce6,
  "4": 0xeb4b4b,
  "5": 0xffff6e,
};
const NEUTRAL = 0xf0287a;

const colorOf = (rarity) => RARITY[String(rarity)] || NEUTRAL;
const num = (value) => Number(value || 0).toLocaleString("en-US");
const medal = (index) => ["1.", "2.", "3."][index] || `${index + 1}.`;

// the slug when the account has one, the id otherwise: both resolve, one reads better
const profileUrl = (card) => `${SITE}/profile/${card.slug || card.userId}`;
const boardUrl = (name) => `${SITE}/fandom/${encodeURIComponent(name)}`;

function showcaseEmbed(card) {
  const embed = new EmbedBuilder()
    .setColor(colorOf(card.pinned && card.pinned.rarity))
    .setTitle(card.username)
    .setURL(profileUrl(card))
    .setFooter({ text: HOST });

  if (card.profilePicture) embed.setThumbnail(card.profilePicture);

  const lines = [`Level ${num(card.level)}`];
  if (card.badge && card.badge.label) lines.push(card.badge.label);
  embed.setDescription(lines.join("  ·  "));

  if (card.pinned) {
    const worn = card.pinned.variant ? `${card.pinned.name} (${card.pinned.variant})` : card.pinned.name;
    embed.addFields({ name: "Pinned", value: `[${worn}](${boardUrl(card.pinned.name)})`, inline: true });
    if (card.pinned.image) embed.setImage(card.pinned.image);
  }

  if (card.fanRank) {
    const standing =
      card.fanRank.rank === 1
        ? `**#1** of ${num(card.fanRank.fans)} fans`
        : `#${card.fanRank.rank} of ${num(card.fanRank.fans)} fans`;
    embed.addFields({
      name: "Fan rank",
      value: `${standing}\n${num(card.fanRank.count)} copies`,
      inline: true,
    });
  }

  if (card.collection && card.collection.distinct) {
    embed.addFields({
      name: "Collection",
      value: `${num(card.collection.distinct)} characters\n${num(card.collection.total)} items`,
      inline: true,
    });
  }

  return embed;
}

function topFanEmbed(board, guildName) {
  const embed = new EmbedBuilder()
    .setColor(colorOf(board.rarity))
    .setTitle(`Top ${board.name} fan in ${guildName}`)
    .setURL(boardUrl(board.name))
    .setFooter({ text: HOST });

  if (board.image) embed.setThumbnail(board.image);

  if (!board.ranks.length) {
    embed.setDescription(
      `Nobody here has pinned **${board.name}** yet. The board is open.
[Take it](${boardUrl(board.name)}), and run \`/link\` first if you have not linked yet.`
    );
    return embed;
  }

  embed.setDescription(
    board.ranks
      .map((row, index) => `${medal(index)} **${row.username}** — ${num(row.count)}`)
      .join("\n")
  );
  // the server's leader is rarely the site's, and the gap is the reason to keep opening
  embed.addFields({
    name: "Worldwide leader",
    value: `${num(board.global)} copies, across ${num(board.fanCount)} fans`,
  });
  return embed;
}

function leaderboardEmbed(payload, guildName) {
  const byCollection = payload.sort === "collection";
  const embed = new EmbedBuilder()
    .setColor(NEUTRAL)
    .setTitle(byCollection ? `Biggest collections in ${guildName}` : `Highest levels in ${guildName}`)
    .setURL(SITE)
    .setFooter({ text: HOST });

  if (!payload.players.length) {
    embed.setDescription("Nobody here has linked an account yet. Run `/link` to be the first.");
    return embed;
  }

  embed.setDescription(
    payload.players
      .map((card, index) => {
        const stat = byCollection
          ? `${num(card.collection && card.collection.distinct)} characters`
          : `level ${num(card.level)}`;
        const pin = card.pinned ? ` · ${card.pinned.name}` : "";
        return `${medal(index)} **${card.username}** — ${stat}${pin}`;
      })
      .join("\n")
  );
  return embed;
}

function linkEmbed(link) {
  return new EmbedBuilder()
    .setColor(NEUTRAL)
    .setTitle("Link your KaniCasino account")
    .setDescription(
      [
        "Open this link while logged in on the site, and your Discord account is attached:",
        `**[Link my account](${link.url})**`,
        "",
        "Only you can see this message, and the link works for 15 minutes.",
        "No account yet? Sign up on that page first, then the same link finishes the job.",
      ].join("\n")
    )
    .setFooter({ text: HOST });
}

const noticeEmbed = (text) =>
  new EmbedBuilder().setColor(NEUTRAL).setDescription(text).setFooter({ text: HOST });

const couponUrl = (code) => `${SITE}/coupon/${encodeURIComponent(code)}`;

const LOTTERY_URL = `${SITE}/lottery`;
const GOLD = 0xffcc00;

// the result of a settled draw and the pot of the next one; names are plain text, so nobody is pinged by them
function lotteryMessage(last, next) {
  const winners = last.jackpotWinners || [];
  const names = winners.map((w) => `**${escapeMarkdown(w.username)}**`).join(", ");
  const result =
    winners.length === 0
      ? `Nobody matched 3. The ${num(last.jackpot)} K₽ jackpot rolls over.`
      : winners.length === 1
        ? `Jackpot won by ${names}: ${num(last.jackpotEach * (winners[0].tickets || 1))} K₽.`
        : `Jackpot won by ${names}: ${num(last.jackpotEach)} K₽ each.`;
  const lines = [result];
  if (next) {
    const at = Math.floor(new Date(next.drawAt).getTime() / 1000);
    lines.push("", `Next draw <t:${at}:R>, jackpot **${num(next.jackpot)} K₽**.`);
  }
  const embed = new EmbedBuilder()
    .setColor(winners.length ? GOLD : NEUTRAL)
    .setTitle(`Lottery draw #${last.number}: ${last.numbers.join(" · ")}`)
    .setURL(LOTTERY_URL)
    .setDescription(lines.join("\n"))
    .setFooter({ text: HOST });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel(`Pick your numbers on ${HOST}`).setStyle(ButtonStyle.Link).setURL(LOTTERY_URL)
  );
  return { allowedMentions: { parse: [] }, embeds: [embed], components: [row] };
}

// her line above, the facts in the embed; the code is printed as well as linked, so a player on another device can type it in
function couponMessage(coupon, { random = Math.random, role = process.env.COUPON_ROLE_ID } = {}) {
  const url = couponUrl(coupon.code);
  const expires = Math.floor(new Date(coupon.expiresAt).getTime() / 1000);
  const embed = new EmbedBuilder()
    .setColor(NEUTRAL)
    .setTitle(`Coupon: ${num(coupon.amount)} K₽`)
    .setURL(url)
    .setDescription(
      [
        `Code: **${coupon.code}**`,
        `Expires <t:${expires}:R>.`,
      ].join("\n")
    )
    .setFooter({ text: HOST });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel(`Redeem on ${HOST}`).setStyle(ButtonStyle.Link).setURL(url)
  );
  const line = couponLine({ amount: `${num(coupon.amount)} K₽` }, random);
  // the bot may ping any role, so each post names the only one it means
  return { content: role ? `<@&${role}> ${line}` : line, allowedMentions: { roles: role ? [role] : [] }, embeds: [embed], components: [row] };
}

const RAFFLE_TAG = "KANI";

// the open raffle. closed is the same post once it is drawn, with the button off; paused says why no new one follows
function raffleMessage(raffle, { closed = false, paused = false, role = process.env.COUPON_ROLE_ID } = {}) {
  const at = Math.floor(new Date(raffle.closesAt).getTime() / 1000);
  const embed = new EmbedBuilder()
    .setColor(GOLD)
    .setTitle(`Daily raffle: ${num(raffle.amount)} K₽`)
    .setDescription(
      closed ? `This one is over.${paused ? ` The raffle is paused until the **${RAFFLE_TAG}** tag is back.` : ""}` : `Wear the **${RAFFLE_TAG}** server tag and press the button.\nOnly one winner! Drawn <t:${at}:R>.`
    )
    .setFooter({ text: HOST });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`raffle:${raffle.id}`).setLabel(closed ? "Closed" : "Enter the raffle").setStyle(ButtonStyle.Primary).setDisabled(closed)
  );
  const message = { allowedMentions: { parse: [] }, embeds: [embed], components: [row] };
  if (closed) return message;
  return { ...message, content: `${role ? `<@&${role}> ` : ""}The raffle is open!`, allowedMentions: { roles: role ? [role] : [] } };
}

// the only person this pings is the winner
function raffleResultMessage(raffle, { random = Math.random } = {}) {
  const { winner } = raffle;
  const embed = new EmbedBuilder()
    .setColor(GOLD)
    .setTitle(`Raffle winner: ${num(raffle.amount)} K₽`)
    .setDescription(`<@${winner.discordId}> takes it! The K₽ is already in their KaniCasino account, **${escapeMarkdown(winner.username)}**.`)
    .setFooter({ text: HOST });
  return {
    content: `<@${winner.discordId}> ${winnerLine(random)}`,
    allowedMentions: { users: [winner.discordId] },
    embeds: [embed],
  };
}

module.exports = { raffleMessage, raffleResultMessage, RAFFLE_TAG, showcaseEmbed, topFanEmbed, leaderboardEmbed, linkEmbed, noticeEmbed, couponMessage, couponUrl, lotteryMessage, LOTTERY_URL, SITE, HOST };
