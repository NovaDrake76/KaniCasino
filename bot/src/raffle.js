const { MessageFlags } = require("discord.js");
const api = require("./api");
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
    return say(`You're not wearing the **${RAFFLE_TAG}** tag. Pick it under Server Tag in your Discord profile settings, then press the button again.`);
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

// one pass over where the raffle stands, and when to look again. everything done is recorded on the site,
// so a restart at any point picks up at the step it stopped on
async function turn(channel, { now = Date.now(), mayOpen = false } = {}) {
  const state = await api.raffle();
  let raffle = state.raffle;
  if (!raffle && !mayOpen) return Date.parse(state.nextAt);
  if (raffle && !raffle.settledAt) {
    const closesAt = Date.parse(raffle.closesAt);
    if (closesAt > now) {
      if (!raffle.messageId) await post(channel, raffle);
      return closesAt;
    }
    raffle = await api.raffleDraw(raffle.id, await wearing(channel.guild, raffle.entrants));
    console.log(`bot: raffle drawn, ${raffle.winner ? "one winner" : "no winner"} from ${raffle.entrants.length} entries`);
  }
  if (raffle && !raffle.announcedAt) {
    if (raffle.messageId) await channel.messages.edit(raffle.messageId, raffleMessage(raffle, { closed: true })).catch(() => {});
    // with no winner the old post just closes
    if (raffle.winner) await channel.send(raffleResultMessage(raffle));
    await api.rafflePosted(raffle.id);
  }
  const next = await api.raffleOpen();
  await post(channel, next);
  return Date.parse(next.closesAt);
}

function start(client) {
  if (!CHANNEL_ID) return null;
  let timer = null;
  // the first raffle ever waits for the draw hour; every later one opens as the last is drawn
  let mayOpen = false;
  const run = async () => {
    let at = Date.now() + RETRY_MS;
    try {
      const channel = await client.channels.fetch(CHANNEL_ID);
      at = await turn(channel, { mayOpen });
      mayOpen = true;
      console.log(`bot: raffle next looked at ${new Date(at).toISOString()}`);
    } catch (err) {
      console.error("bot raffle:", err.message);
    }
    timer = setTimeout(run, Math.max(1000, at - Date.now()));
  };
  run();
  return () => clearTimeout(timer);
}

module.exports = { CHANNEL_ID, isRaffle, wearsTag, tagged, wearing, pressed, turn, start };
