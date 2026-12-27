const { MessageFlags } = require("discord.js");
const api = require("./api");
const { perksOf, LOOK_MS } = require("./boosts");
const { noticeEmbed, raffleMessage, raffleResultMessage, RAFFLE_TAG } = require("./embeds");

// the channel the daily raffle runs in, which also decides whose tag counts. unset, there is no raffle
const CHANNEL_ID = process.env.RAFFLE_CHANNEL_ID || "";
const RETRY_MS = 5 * 60 * 1000;
// what discord answers for somebody who is no longer in the server
const UNKNOWN_MEMBER = 10007;

const isRaffle = (customId) => String(customId || "").startsWith("raffle:");

const wearsTag = (user, guildId) =>
  !!user && !!user.primaryGuild && user.primaryGuild.identityEnabled === true && String(user.primaryGuild.identityGuildId) === String(guildId);

// asked fresh each time: the cached copy can be from before the tag went on, or came off
async function tagged(guild, discordId) {
  try {
    const member = await guild.members.fetch({ user: discordId, force: true });
    return wearsTag(member.user, guild.id);
  } catch (err) {
    if (err.code === UNKNOWN_MEMBER) return false;
    throw err;
  }
}

// one request per entrant, once a day. an error here stops the draw rather than dropping somebody from it
async function wearing(guild, ids) {
  const out = [];
  for (const id of ids) if (await tagged(guild, id)) out.push(id);
  return out;
}

const REFUSALS = {
  notLinked: "I can't pay someone I don't know. Link your KaniCasino account with `/link`, then press it again.",
  limited: "Your account is limited, so you cannot enter.",
  already: "You're already in. Pressing it twice doesn't double your luck.",
  closed: "That one is over. Look for the newest raffle.",
};

async function pressed(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const say = (text) => interaction.editReply({ embeds: [noticeEmbed(text)] });
  if (!(await tagged(interaction.guild, interaction.user.id))) {
    const { tag } = await perksOf(interaction.guild);
    return say(
      tag
        ? `You're not wearing the **${RAFFLE_TAG}** tag. Pick it under Server Tag in your Discord profile settings, then press the button again.`
        : `The server lost its **${RAFFLE_TAG}** tag, so nobody new can enter. If you were already in, you still are.`
    );
  }
  try {
    const entry = await api.raffleEnter(interaction.customId.split(":")[1], interaction.user.id);
    const at = Math.floor(new Date(entry.closesAt).getTime() / 1000);
    const rest = entry.resting ? " You won recently, so you only get it if nobody else can." : "";
    return await say(`You're in. Keep the tag on until the draw <t:${at}:R>.${rest}`);
  } catch (err) {
    const text = REFUSALS[err.data && err.data.reason];
    if (!text) throw err;
    return say(text);
  }
}

async function post(channel, raffle) {
  const message = await channel.send(raffleMessage(raffle));
  await api.rafflePosted(raffle.id, message.id);
}

const close = async (channel, raffle, paused) => {
  if (raffle.messageId) await channel.messages.edit(raffle.messageId, raffleMessage(raffle, { closed: true, paused })).catch(() => {});
};

// one pass over where the raffle stands, and when the next step is due: never while the server has no tag to wear.
// everything done is recorded on the site, so a restart at any point picks up at the step it stopped on
async function turn(channel, { now = Date.now() } = {}) {
  const { tag } = await perksOf(channel.guild);
  let { raffle } = await api.raffle();
  if (raffle && !raffle.settledAt) {
    const closesAt = Date.parse(raffle.closesAt);
    if (closesAt > now && !tag && !raffle.entrants.length) {
      await api.raffleCancel(raffle.id);
      await close(channel, raffle, true);
      return Infinity;
    }
    if (closesAt > now) {
      if (!raffle.messageId) await post(channel, raffle);
      return closesAt;
    }
    // losing the tag took it off everybody, so whoever got in while it was there still counts
    raffle = await api.raffleDraw(raffle.id, tag ? await wearing(channel.guild, raffle.entrants) : raffle.entrants);
    console.log(`bot: raffle drawn, ${raffle.winner ? "one winner" : "no winner"} from ${raffle.entrants.length} entries`);
  }
  if (raffle && !raffle.announcedAt) {
    await close(channel, raffle, !tag);
    // with no winner the old post just closes
    if (raffle.winner) await channel.send(raffleResultMessage(raffle));
    await api.rafflePosted(raffle.id);
  }
  if (!tag) return Infinity;
  const next = await api.raffleOpen();
  await post(channel, next);
  return Date.parse(next.closesAt);
}

function start(client) {
  if (!CHANNEL_ID) return null;
  let timer = null;
  let due = null;
  const run = async () => {
    let wait = RETRY_MS;
    try {
      const at = await turn(await client.channels.fetch(CHANNEL_ID));
      if (at !== due) console.log(at === Infinity ? "bot: no server tag, the raffle is paused" : `bot: raffle draws at ${new Date(at).toISOString()}`);
      due = at;
      wait = Math.min(LOOK_MS, Math.max(1000, at - Date.now()));
    } catch (err) {
      console.error("bot raffle:", err.message);
    }
    timer = setTimeout(run, wait);
  };
  run();
  return () => clearTimeout(timer);
}

module.exports = { CHANNEL_ID, isRaffle, wearsTag, tagged, wearing, pressed, turn, start };
