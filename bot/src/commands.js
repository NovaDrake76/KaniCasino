const { SlashCommandBuilder, MessageFlags, ContainerBuilder, TextDisplayBuilder } = require("discord.js");
const api = require("./api");
const { showcaseEmbed, topFanEmbed, leaderboardEmbed, linkEmbed, noticeEmbed, SITE } = require("./embeds");
const { buildStrip, spinningFrame, revealFrame, demoFrame, FRAMES, FRAME_MS } = require("./spin");
const { categoryFrame, caseFrame, tokenOf, label } = require("./menu");

// rejected in the bot's own memory, before any http call. spamming a command costs a map
// lookup here rather than a query on a link that carries about 100 KB/s.
const COOLDOWN_MS = 5000;
const lastUsed = new Map();

function onCooldown(userId, name) {
  const key = `${userId}:${name}`;
  const now = Date.now();
  const previous = lastUsed.get(key) || 0;
  if (now - previous < COOLDOWN_MS) return Math.ceil((COOLDOWN_MS - (now - previous)) / 1000);
  lastUsed.set(key, now);
  return 0;
}

// the map would otherwise hold a row per user per command forever
setInterval(() => {
  const cutoff = Date.now() - COOLDOWN_MS * 4;
  for (const [key, at] of lastUsed) if (at < cutoff) lastUsed.delete(key);
}, 60000).unref();

// never state that an account is missing without saying how to get one: on its own that
// reads as a refusal, and somebody has to answer "so how do I link it?" by hand
const LINK_HINT = "Run `/link` to attach one, it takes about a minute.";
const NOT_LINKED = `You have not linked a KaniCasino account yet. ${LINK_HINT}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const V2 = { flags: MessageFlags.IsComponentsV2 };

// the components v2 flag cannot be added to a message that was made without it, so the
// first frame is the reply itself rather than a deferral. it costs nothing to draw and
// buys the whole three second window for the call behind it.
const OPENING = () =>
  new ContainerBuilder()
    .setAccentColor(0x4a4a5a)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("Opening…"));

// the two menus, built here because both of them are a read plus a frame and the mention
// handler, the bare /open and the select all want the same payload
async function seriesMenu() {
  const { categories } = await api.categories();
  return { components: [categoryFrame(categories)], ...V2 };
}

// the pager carries a digest rather than the name, so a page click resolves it against the
// shelf list first. that is the same small grouped read the series menu already does.
async function categoryFor(token) {
  const { categories } = await api.categories();
  const found = (categories || []).find((one) => tokenOf(one.name) === token);
  return found ? found.name : null;
}

async function casesMenu(category, offset) {
  const page = await api.cases("", null, { category, offset });
  return {
    components: [
      caseFrame({ category, cases: page.cases || [], total: page.total || 0, offset: page.offset || 0 }),
    ],
    ...V2,
  };
}

// shared by the command, the menu and the "open another" button, which is the quickest way
// to open the same case again and the reason the command only has to be typed once.
// `channel` is for the menu: that interaction is spent closing the select, so the spin is
// posted as its own message and edited in place rather than being the interaction's reply.
async function runOpen(interaction, caseId, { channel } = {}) {
  const post = channel ? await channel.send({ components: [OPENING()], ...V2 }) : null;
  const draw = post ? (payload) => post.edit(payload) : (payload) => interaction.editReply(payload);

  if (!post && !interaction.replied && !interaction.deferred) {
    await interaction.reply({ components: [OPENING()], ...V2 });
  }
  // a spin the menu started is its own message, so the handler upstream cannot turn it into
  // the error the way it does for a reply. without this, "Opening…" sits there for good.
  if (post) return spin(interaction, caseId, draw).catch(async (err) => {
    await draw({ components: [failedFrame(err)], ...V2 }).catch(() => {});
    throw err;
  });
  return spin(interaction, caseId, draw);
}

// what the site said, when it said anything a player can act on; the wording matches the
// interaction handler so the two routes into a spin fail identically
function failedFrame(err) {
  const said = err && (err.status === 403 || err.status === 409) && err.message;
  return new ContainerBuilder()
    .setAccentColor(0x4a4a5a)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(said || "The site did not answer. Try again in a moment.")
    );
}

async function spin(interaction, caseId, draw) {
  let opened = null;
  let demo = null;
  try {
    opened = await api.openCase(interaction.user.id, interaction.id, caseId, 1);
  } catch (err) {
    // no account is not a refusal here: it is the whole pitch. spin it anyway, keep
    // nothing, and say so. any other 404 is a real one and belongs to the caller.
    if (err.status === 404 && err.data.notLinked) demo = await api.preview(caseId);
    else throw err;
  }

  const caseTitle = opened ? opened.case.title : demo.case.title;
  const won = opened ? opened.items[0] : demo.item;
  const strip = buildStrip(opened ? opened.reel : demo.reel, won.name);

  // the last frame is the landing, so the reel arrives on the item actually won rather
  // than being swapped out mid-spin for a card that came from nowhere
  for (let frame = 0; frame < FRAMES; frame += 1) {
    const landing = frame === FRAMES - 1;
    await draw({
      components: [spinningFrame(caseTitle, strip, frame, landing ? won.name : null, won.rarity)],
      ...V2,
    });
    await sleep(FRAME_MS);
  }

  if (demo) {
    await draw({ components: [demoFrame({ item: demo.item, caseTitle })], ...V2 });
    return;
  }

  await draw({
    components: [
      revealFrame({
        item: won,
        caseTitle,
        caseId: opened.case.id,
        ownerId: interaction.user.id,
        fanRank: opened.fanRank,
      }),
    ],
    ...V2,
  });
}

const theyAreNotLinked = (name) =>
  `**${name}** has not linked a KaniCasino account yet. They can attach one with \`/link\`.`;

const commands = [
  {
    data: new SlashCommandBuilder()
      .setName("link")
      .setDescription("Attach your KaniCasino account to this Discord user"),
    async run(interaction) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const link = await api.linkStart(interaction.user.id, interaction.user.username);
      if (link.alreadyLinked) {
        await interaction.editReply({
          embeds: [
            noticeEmbed(
              `You are already linked to **${link.username}**. Change it from the settings tab on ${SITE}.`
            ),
          ],
        });
        return;
      }
      await interaction.editReply({ embeds: [linkEmbed(link)] });
    },
  },
  {
    // two boxes, in this order, because discord focuses the first one: the dropdown that
    // opens on its own is the series, and the case list below it is narrowed to whatever
    // series is already in the command. one flat list of every case was the thing that
    // made picking a case a guess.
    data: new SlashCommandBuilder()
      .setName("open")
      .setDescription("Open a case")
      .addStringOption((option) =>
        option
          .setName("series")
          .setDescription("Which series")
          .setRequired(false)
          .setAutocomplete(true)
      )
      .addStringOption((option) =>
        option
          .setName("case")
          .setDescription("Which case, from that series")
          .setRequired(false)
          .setAutocomplete(true)
      ),
    async autocomplete(interaction) {
      const focused = interaction.options.getFocused(true);

      if (focused.name === "series") {
        const { categories } = await api.categories();
        const typed = String(focused.value || "").toLowerCase();
        await interaction.respond(
          (categories || [])
            .filter((one) => label(one.name).toLowerCase().includes(typed))
            .slice(0, 25)
            .map((one) => ({
              name: `${label(one.name)}  ·  ${one.count} cases  ·  from K₽ ${one.from.toLocaleString("en-US")}`.slice(0, 100),
              value: String(one.name).slice(0, 100),
            }))
        );
        return;
      }

      // the series already chosen narrows this list. without one it is every case, which
      // is the old behaviour and still the right answer for somebody who knows the name.
      const series = interaction.options.getString("series");
      const { cases } = await api.cases(
        focused.value,
        interaction.user.id,
        series ? { category: series } : undefined
      );
      await interaction.respond(
        (cases || []).slice(0, 25).map((one) => ({
          // the series stays on the label when the box is unfiltered, since the titles do
          // not carry it and two shelves can hold a similar name
          name: [one.title, series ? null : one.category, `K₽ ${one.price.toLocaleString("en-US")}`]
            .filter(Boolean)
            .join("  ·  ")
            .slice(0, 100),
          value: String(one.id).slice(0, 100),
        }))
      );
    },
    async run(interaction) {
      const caseId = interaction.options.getString("case");
      if (caseId) return runOpen(interaction, caseId);
      // a series and no case lands on that shelf; neither lands on the series menu, so
      // the command works with nothing typed at all
      const series = interaction.options.getString("series");
      if (series) return interaction.reply(await casesMenu(series, 0));
      return interaction.reply(await seriesMenu());
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("showcase")
      .setDescription("Show a player's pinned character and standing")
      .addUserOption((option) =>
        option.setName("player").setDescription("Whose card to show. Defaults to you.")
      ),
    async run(interaction) {
      await interaction.deferReply();
      const target = interaction.options.getUser("player") || interaction.user;
      const card = await api.showcase(target.id);
      await interaction.editReply({ embeds: [showcaseEmbed(card)] });
    },
    notFound: (interaction) => {
      const target = interaction.options.getUser("player");
      return target ? theyAreNotLinked(target.username) : NOT_LINKED;
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("topfan")
      .setDescription("Who in this server collects a character hardest")
      .addStringOption((option) =>
        option.setName("character").setDescription("The character to rank").setRequired(true)
      ),
    async run(interaction) {
      await interaction.deferReply();
      const name = interaction.options.getString("character");
      const board = await api.topFan(name, interaction.guildId);
      await interaction.editReply({ embeds: [topFanEmbed(board, interaction.guild.name)] });
    },
    notFound: (interaction) =>
      `No character called **${interaction.options.getString("character")}**. Browse them at ${SITE}/fandom`,
  },
  {
    data: new SlashCommandBuilder()
      .setName("leaderboard")
      .setDescription("The KaniCasino players in this server")
      .addStringOption((option) =>
        option
          .setName("sort")
          .setDescription("What to rank by")
          .addChoices(
            { name: "Level", value: "level" },
            { name: "Collection", value: "collection" }
          )
      ),
    async run(interaction) {
      await interaction.deferReply();
      const sort = interaction.options.getString("sort") || "level";
      const payload = await api.leaderboard(interaction.guildId, sort);
      await interaction.editReply({ embeds: [leaderboardEmbed(payload, interaction.guild.name)] });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("pings")
      .setDescription("Get pinged for coupon drops and raffles, or stop")
      .addStringOption((option) =>
        option
          .setName("list")
          .setDescription("In to be pinged, out to stop")
          .setRequired(true)
          .addChoices({ name: "List me in", value: "in" }, { name: "List me out", value: "out" })
      ),
    async run(interaction) {
      const wantsIn = interaction.options.getString("list") === "in";
      await interaction.reply({ flags: MessageFlags.Ephemeral, embeds: [noticeEmbed(await setPings(interaction.member, wantsIn))] });
    },
  },
  {
    data: new SlashCommandBuilder().setName("help").setDescription("What this bot is"),
    async run(interaction) {
      await interaction.reply({ flags: MessageFlags.Ephemeral, embeds: [helpEmbed()] });
    },
  },
];

// the pings are a role, so discord keeps the list; it only exists in the home server
async function setPings(member, wantsIn, roleId = process.env.COUPON_ROLE_ID) {
  if (!roleId || !member || !member.guild.roles.cache.has(roleId)) return `Pings only work in the KaniCasino server. Join it from ${SITE}`;
  try {
    if (wantsIn) await member.roles.add(roleId);
    else await member.roles.remove(roleId);
  } catch (err) {
    console.error("bot pings:", err.message);
    return "I could not change that right now. Try again in a moment.";
  }
  return wantsIn
    ? "You're on the list. I'll ping you for coupon drops and raffles. `/pings` with List me out stops it."
    : "You're off the list. No more pings from me. `/pings` with List me in brings them back.";
}

// /help and the mention's "what else can you do?" say the same thing
function helpEmbed() {
  return noticeEmbed(
    [
      `**KaniCasino** is a fake-coin casino where you open cases, collect characters and fight for their fan boards.`,
      "",
      "`/open` open a case: pick a series, then a case from it",
      "`/link` attach your account, once",
      "`/showcase` your pinned character and standing",
      "`/topfan` who in this server collects a character hardest",
      "`/leaderboard` the players in this server",
      "`/pings` get pinged for coupon drops and raffles, or stop",
      "",
      `Everything else, and every case, is at ${SITE}`,
    ].join("\n")
  );
}

module.exports = { commands, onCooldown, runOpen, seriesMenu, casesMenu, categoryFor, failedFrame, helpEmbed, setPings };
