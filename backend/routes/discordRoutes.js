const express = require("express");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const router = express.Router();

const User = require("../models/User");
const DiscordLink = require("../models/DiscordLink");
const FanBoard = require("../models/FanBoard");
const Case = require("../models/Case");
const Roll = require("../models/Roll");
const DiscordOpen = require("../models/DiscordOpen");
const { isAuthenticated } = require("../middleware/authMiddleware");
const { visible } = require("../utils/visibility");
const badges = require("../utils/badges");
const verification = require("../utils/verification");
const { openCase, MAX_PER_OPEN } = require("../games/openCase");
const { pickFromRanges, TOTAL } = require("../utils/provablyFair");
const { buildRangeTable } = require("../utils/caseRanges");
const { sellValue } = require("../utils/itemValue");
const coupons = require("../utils/coupons");
const raffle = require("../utils/raffle");

// how long a link code stays redeemable. long enough to switch to a browser and log in,
// short enough that a code read off someone else's screen is worthless by the time it lands.
const LINK_TTL_MS = 15 * 60 * 1000;
// a discord account younger than this cannot link. the snowflake carries its creation
// time, so throwaway alts farming the bonus are turned away without a lookup.
const MIN_ACCOUNT_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const DISCORD_EPOCH = 1420070400000;
// the home server. membership of this one, and only this one, is what the gift boost pays.
const HOME_GUILD_ID = process.env.DISCORD_GUILD_ID || "";
// how many rows a server board hands back, which is also what caps every query below
const BOARD_ROWS = 15;
// a player is only ever counted in this many servers, so the array cannot grow unbounded
const MAX_GUILDS = 25;

// the only fields the bot is ever given. the inventory is never one of them: it reaches
// 21k entries, and everything these cards show is already summarised on the document.
const CARD_FIELDS = {
  username: 1,
  slug: 1,
  level: 1,
  xp: 1,
  profilePicture: 1,
  fixedItem: 1,
  fanRank: 1,
  collectionRank: 1,
  badges: 1,
  selectedBadge: 1,
  discordId: 1,
  discordName: 1,
};

// a player types this into autocomplete, so it is data, never pattern
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// no ambiguous glyphs: this gets read off a phone screen and typed back
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const makeCode = () =>
  Array.from(crypto.randomBytes(8), (byte) => ALPHABET[byte % ALPHABET.length]).join("");

const snowflakeDate = (id) => {
  if (!/^\d{5,25}$/.test(String(id || ""))) return null;
  return new Date(Number(BigInt(id) >> 22n) + DISCORD_EPOCH);
};

// the bot is the only caller. the site api key ships inside the frontend bundle, so it
// cannot be what guards a route that mints link codes for an arbitrary discord id.
const botOnly = (req, res, next) => {
  const expected = process.env.DISCORD_BOT_SECRET;
  if (!expected) return res.status(503).json({ message: "Discord bot is not configured" });
  const given = req.headers["x-bot-secret"];
  if (typeof given !== "string" || given.length !== expected.length) {
    return res.status(403).json({ message: "Forbidden" });
  }
  if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return res.status(403).json({ message: "Forbidden" });
  }
  next();
};

const publicCard = (user) => ({
  userId: user._id,
  slug: user.slug || null,
  username: user.username,
  level: user.level || 0,
  xp: user.xp || 0,
  profilePicture: user.profilePicture || null,
  discordName: user.discordName || null,
  pinned:
    user.fixedItem && user.fixedItem.name
      ? {
          name: user.fixedItem.name,
          variant: user.fixedItem.variant || null,
          image: user.fixedItem.image || null,
          rarity: user.fixedItem.rarity || null,
        }
      : null,
  fanRank:
    user.fanRank && user.fanRank.name
      ? {
          name: user.fanRank.name,
          count: user.fanRank.count || 0,
          rank: user.fanRank.rank || null,
          fans: user.fanRank.fans || 0,
          second: user.fanRank.second || 0,
        }
      : null,
  collection: user.collectionRank
    ? {
        distinct: user.collectionRank.distinct || 0,
        total: user.collectionRank.total || 0,
        rank: user.collectionRank.rank || null,
      }
    : null,
  badge: badges.wornBadge(user) || null,
});

// a linked player running a command here is what puts them on this server's boards. it is
// who plays rather than who is a member, so the bot never needs the guild member list.
router.post("/seen", botOnly, async (req, res) => {
  try {
    const discordId = String((req.body && req.body.discordId) || "");
    const guildId = String((req.body && req.body.guildId) || "");
    if (!discordId || !guildId) return res.status(400).json({ message: "Missing discordId or guildId" });

    await User.updateOne(
      { discordId, discordGuilds: { $ne: guildId } },
      // push rather than addToSet because only push can cap the array, and the $ne in the
      // filter is what makes the two equivalent here
      { $push: { discordGuilds: { $each: [guildId], $slice: -MAX_GUILDS } } }
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("discord seen:", err.message);
    res.status(500).json({ message: "Could not record the server" });
  }
});

// the bot pushes membership here off guildMemberAdd, guildMemberRemove and its boot sync,
// so the gift reads a boolean it already has rather than asking discord mid-spin. one write
// per join or leave, and a nightly reconcile, against a base of a few thousand users.
router.post("/membership", botOnly, async (req, res) => {
  try {
    const guildId = String((req.body && req.body.guildId) || "");
    if (!guildId || (HOME_GUILD_ID && guildId !== HOME_GUILD_ID)) {
      return res.status(400).json({ message: "Not the home server" });
    }

    const now = new Date();
    // a full sync sends the member list and everyone missing from it has left
    if (Array.isArray(req.body && req.body.members)) {
      const members = req.body.members.map(String).filter((id) => /^\d{5,25}$/.test(id));
      const joined = await User.updateMany(
        { discordId: { $in: members } },
        { $set: { discordInGuild: true, discordGuildSyncedAt: now } }
      );
      const left = await User.updateMany(
        { discordId: { $exists: true, $nin: members }, discordInGuild: true },
        { $set: { discordInGuild: false, discordGuildSyncedAt: now } }
      );
      return res.json({ ok: true, inGuild: joined.modifiedCount, left: left.modifiedCount });
    }

    const discordId = String((req.body && req.body.discordId) || "");
    if (!/^\d{5,25}$/.test(discordId)) return res.status(400).json({ message: "Missing discordId" });
    const present = req.body.present !== false;
    const done = await User.updateOne(
      { discordId },
      { $set: { discordInGuild: present, discordGuildSyncedAt: now } }
    );
    res.json({ ok: true, matched: done.matchedCount });
  } catch (err) {
    console.error("discord membership:", err.message);
    res.status(500).json({ message: "Could not record membership" });
  }
});

router.post("/link/start", botOnly, async (req, res) => {
  try {
    const discordId = String((req.body && req.body.discordId) || "");
    const discordName = String((req.body && req.body.discordName) || "").slice(0, 64);
    if (!/^\d{5,25}$/.test(discordId)) return res.status(400).json({ message: "Missing discordId" });

    const born = snowflakeDate(discordId);
    if (!born || Date.now() - born.getTime() < MIN_ACCOUNT_AGE_MS) {
      return res.status(403).json({ message: "Discord accounts under two weeks old cannot be linked yet." });
    }

    const existing = await User.findOne({ discordId }, { username: 1 }).lean();
    if (existing) return res.json({ alreadyLinked: true, username: existing.username });

    const code = makeCode();
    const expiresAt = new Date(Date.now() + LINK_TTL_MS);
    await DiscordLink.findOneAndUpdate(
      { discordId },
      { $set: { code, discordName, expiresAt, createdAt: new Date() } },
      { upsert: true }
    );

    const site = (process.env.SITE_URL || "https://kanicasino.com").replace(/\/$/, "");
    res.json({ code, url: site + "/link/discord?code=" + code, expiresAt });
  } catch (err) {
    console.error("discord link start:", err.message);
    res.status(500).json({ message: "Could not start the link" });
  }
});

// redeemed from the site, by whoever is logged in there. that session is the proof of
// which account is being linked, which is why the bot cannot do this half on its own.
router.post("/link/complete", isAuthenticated, async (req, res) => {
  try {
    const code = String((req.body && req.body.code) || "").trim().toUpperCase();
    if (!code) return res.status(400).json({ message: "Missing code" });

    const pending = await DiscordLink.findOne({ code }).lean();
    if (!pending || pending.expiresAt <= new Date()) {
      return res.status(404).json({ message: "That code has expired. Run /link again in Discord." });
    }

    const taken = await User.findOne({ discordId: pending.discordId }, { username: 1 }).lean();
    if (taken) {
      await DiscordLink.deleteOne({ code });
      return res.status(409).json({ message: "That Discord account is already linked to " + taken.username + ". Unlink it from that account's settings tab first." });
    }

    const mine = await User.findById(req.user._id, { discordId: 1, username: 1 }).lean();
    if (!mine) return res.status(404).json({ message: "User not found" });
    if (mine.discordId) {
      return res.status(409).json({ message: "This account is already linked to a Discord user. Change it from the settings tab on your profile." });
    }

    // someone already in the server would otherwise wait for the bot's next full member sync
    const member = await inHomeGuild(pending.discordId);
    const done = await User.updateOne(
      { _id: req.user._id, discordId: { $exists: false } },
      {
        $set: {
          discordId: pending.discordId,
          discordName: pending.discordName,
          discordLinkedAt: new Date(),
          ...(member === null ? {} : { discordInGuild: member, discordGuildSyncedAt: new Date() }),
        },
      }
    );
    if (!done.modifiedCount) return res.status(409).json({ message: "This account is already linked. Change it from the settings tab on your profile." });
    await DiscordLink.deleteOne({ code });
    // one discord account per site account, so a link verifies it
    await verification.onVerified(req.user._id);

    res.json({ username: mine.username, discordName: pending.discordName || null });
  } catch (err) {
    // the unique index is the real guard against two accounts racing for one discord id
    if (err && err.code === 11000) {
      return res.status(409).json({ message: "That Discord account is already linked. Unlink it from that account first." });
    }
    console.error("discord link complete:", err.message);
    res.status(500).json({ message: "Could not finish the link" });
  }
});

router.delete("/link", isAuthenticated, async (req, res) => {
  try {
    await User.updateOne(
      { _id: req.user._id },
      // the membership flag goes too: left behind, it would pay the next account linked the gift boost
      {
        $unset: {
          discordId: "",
          discordName: "",
          discordLinkedAt: "",
          discordGuilds: "",
          discordInGuild: "",
          discordGuildSyncedAt: "",
        },
      }
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("discord unlink:", err.message);
    res.status(500).json({ message: "Could not unlink" });
  }
});

// whether the logged-in player has a discord account attached, for the profile page
router.get("/link/me", isAuthenticated, async (req, res) => {
  try {
    const user = await User.findById(req.user._id, { discordName: 1, discordId: 1, discordLinkedAt: 1, discordInGuild: 1 }).lean();
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({
      linked: !!user.discordId,
      discordName: user.discordName || null,
      linkedAt: user.discordLinkedAt || null,
      // a link that could not seat them leaves them outside the server, and settings offers the way in
      inGuild: !!user.discordId && user.discordInGuild === true,
    });
  } catch (err) {
    console.error("discord link me:", err.message);
    res.status(500).json({ message: "Could not read your link" });
  }
});

// linking the other way round: from the site, with no bot involved. discord is the only
// thing that can say which account a browser belongs to, so it has to be asked directly.
const DISCORD_API = "https://discord.com/api/v10";
const OAUTH_TTL = "10m";

const siteUrl = () => (process.env.SITE_URL || "https://kanicasino.com").replace(/\/$/, "");
const redirectUri = () =>
  process.env.DISCORD_REDIRECT_URI || `${(process.env.API_URL || "").replace(/\/$/, "")}/discord/oauth/callback`;

router.get("/oauth/start", isAuthenticated, async (req, res) => {
  try {
    if (!process.env.DISCORD_CLIENT_ID || !process.env.DISCORD_CLIENT_SECRET) {
      return res.status(503).json({ message: "Discord linking is not configured" });
    }
    const mine = await User.findById(req.user._id, { discordId: 1 }).lean();
    if (!mine) return res.status(404).json({ message: "User not found" });
    if (mine.discordId) return res.status(409).json({ message: "This account is already linked to a Discord user. Change it from the settings tab on your profile." });

    // the state is signed rather than stored: it says which session opened the flow, it
    // expires on its own, and a callback replayed by anyone else carries no session at all
    const state = jwt.sign({ userId: String(req.user._id), use: "discord-oauth" }, process.env.JWT_SECRET, {
      expiresIn: OAUTH_TTL,
    });
    const url = new URL("https://discord.com/oauth2/authorize");
    url.searchParams.set("client_id", process.env.DISCORD_CLIENT_ID);
    url.searchParams.set("redirect_uri", redirectUri());
    url.searchParams.set("response_type", "code");
    // guilds.join rides along so the callback can seat them in the server itself: one
    // approval instead of link here, then find the invite, then join. identify is still
    // the whole read: an id and a name, no email, no server list, no messages.
    url.searchParams.set("scope", HOME_GUILD_ID ? "identify guilds.join" : "identify");
    url.searchParams.set("state", state);
    res.json({ url: url.toString() });
  } catch (err) {
    console.error("discord oauth start:", err.message);
    res.status(500).json({ message: "Could not start linking" });
  }
});

// puts the player into the home server with the token they just granted. null means the
// attempt was never made, so nothing is written and the bot's own events stay the truth.
async function joinHomeGuild(discordId, accessToken) {
  if (!HOME_GUILD_ID || !process.env.DISCORD_BOT_TOKEN) return null;
  try {
    const r = await fetch(`${DISCORD_API}/guilds/${HOME_GUILD_ID}/members/${discordId}`, {
      method: "PUT",
      headers: {
        Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ access_token: accessToken }),
      signal: AbortSignal.timeout(8000),
    });
    // 201 seated them, 204 says they were already in
    if (r.status === 201 || r.status === 204) return true;
    // the player only sees a link without the server, so the reason goes to the log: 50013 is the bot missing Create Invite
    const body = await r.json().catch(() => ({}));
    console.error("discord join refused:", r.status, body.code || "");
    return null;
  } catch {
    return null;
  }
}

// whether a discord account is in the home server now. null means discord was not asked or
// gave no clear answer, so nothing is written and the bot's own events stay the truth.
async function inHomeGuild(discordId) {
  if (!HOME_GUILD_ID || !process.env.DISCORD_BOT_TOKEN) return null;
  try {
    const r = await fetch(`${DISCORD_API}/guilds/${HOME_GUILD_ID}/members/${discordId}`, {
      headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` },
      signal: AbortSignal.timeout(5000),
    });
    if (r.ok) return true;
    // 10007 is "unknown member"; any other 404, like an unknown server, proves nothing
    const body = r.status === 404 ? await r.json().catch(() => ({})) : {};
    return body.code === 10007 ? false : null;
  } catch {
    return null;
  }
}

// discord sends the player's browser here, so it carries no api key and no bearer token.
// mounted ahead of the api-key gate in index.js, and everything it trusts comes out of the
// signed state or from discord itself.
async function oauthCallback(req, res) {
  const done = (userId, status) =>
    res.redirect(`${siteUrl()}/profile/${userId || "me"}?tab=settings&discord=${status}`);

  let userId = null;
  try {
    const { code, state } = req.query;
    if (!code || !state) return done(null, "failed");

    let claim;
    try {
      claim = jwt.verify(String(state), process.env.JWT_SECRET);
    } catch {
      // the signature is still checked, so this cannot be pointed anywhere by a stranger.
      // it only recovers whose settings page to land on: the answer is still no.
      let expired = null;
      try {
        expired = jwt.verify(String(state), process.env.JWT_SECRET, { ignoreExpiration: true });
      } catch {
        expired = null;
      }
      return done(expired && expired.use === "discord-oauth" ? expired.userId : null, "expired");
    }
    if (claim.use !== "discord-oauth") return done(null, "failed");
    userId = claim.userId;

    const token = await fetch(`${DISCORD_API}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: redirectUri(),
      }),
      signal: AbortSignal.timeout(8000),
    }).then((r) => (r.ok ? r.json() : null));
    if (!token || !token.access_token) return done(userId, "failed");

    const me = await fetch(`${DISCORD_API}/users/@me`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(8000),
    }).then((r) => (r.ok ? r.json() : null));
    if (!me || !me.id) return done(userId, "failed");

    const born = snowflakeDate(me.id);
    if (!born || Date.now() - born.getTime() < MIN_ACCOUNT_AGE_MS) return done(userId, "young");

    const taken = await User.findOne({ discordId: me.id }, { _id: 1 }).lean();
    if (taken) return done(userId, String(taken._id) === String(userId) ? "already" : "taken");

    // seat them in the server on the same approval. it is best effort on purpose: a
    // refused join must not cost them the link they just granted.
    const seated = await joinHomeGuild(me.id, token.access_token);

    const written = await User.updateOne(
      { _id: userId, discordId: { $exists: false } },
      {
        $set: {
          discordId: me.id,
          discordName: me.username || null,
          discordLinkedAt: new Date(),
          ...(seated === null ? {} : { discordInGuild: seated, discordGuildSyncedAt: new Date() }),
        },
      }
    );
    if (!written.modifiedCount) return done(userId, "already");
    await verification.onVerified(userId);
    return done(userId, seated ? "joined" : "linked");
  } catch (err) {
    // the unique index is still the last word if two browsers race the same discord account
    if (err && err.code === 11000) return done(userId, "taken");
    console.error("discord oauth callback:", err.message);
    return done(userId, "failed");
  }
}

// the dearest cases stay on the site. a chat window is a fine place to pull a character
// out of a 12k case and a poor one to spend a million, and the reveal that makes an
// expensive opening worth watching does not survive the trip into an embed.
const MAX_CASE_PRICE = Number(process.env.DISCORD_MAX_CASE_PRICE || 20000);
// how many the autocomplete can show
const CASE_CHOICES = 25;

const publicCase = (one) => ({
  id: one._id,
  title: one.title,
  price: one.price || 0,
  image: one.image || null,
  category: one.category || "",
});

// a case with no category is its own shelf, and an empty string cannot be a select value
const NO_CATEGORY = "~none";
const categoryFilter = (name) =>
  name === NO_CATEGORY ? { $in: ["", null] } : name;

// the shelves the menu opens with. one grouped pass over a collection of tens of documents,
// behind the same price cap the case list uses, so the menu never offers what /open refuses.
router.get("/categories", botOnly, async (req, res) => {
  try {
    const rows = await Case.aggregate([
      { $match: { price: { $lte: MAX_CASE_PRICE } } },
      {
        $group: {
          _id: { $ifNull: ["$category", ""] },
          count: { $sum: 1 },
          from: { $min: "$price" },
        },
      },
      { $sort: { count: -1, _id: 1 } },
    ]);
    res.json({
      categories: rows.map((row) => ({
        name: row._id || NO_CATEGORY,
        count: row.count,
        from: row.from || 0,
      })),
    });
  } catch (err) {
    console.error("discord categories:", err.message);
    res.status(500).json({ message: "Could not load the categories" });
  }
});

// what the bot offers in autocomplete. with an empty box it leads with the cases this
// player last opened, which is what makes opening the same one again quick to type.
// `category` instead switches it to a stable page of one shelf, for the menu.
router.get("/cases", botOnly, async (req, res) => {
  try {
    const search = String(req.query.q || "").trim();
    const category = String(req.query.category || "").trim();
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const filter = { price: { $lte: MAX_CASE_PRICE } };

    // a page has to be the same slice every time it is asked for, so this path is counted
    // and skipped in mongo and never gets the per-player reshuffle below: a list that
    // reorders between pages shows the same case twice and hides another entirely
    if (category) {
      filter.category = categoryFilter(category);
      const [page, total] = await Promise.all([
        Case.find(filter, { title: 1, price: 1, image: 1, category: 1 })
          .sort({ price: 1, _id: 1 })
          .skip(offset)
          .limit(CASE_CHOICES)
          .lean(),
        Case.countDocuments(filter),
      ]);
      return res.json({
        cases: page.map(publicCase),
        total,
        offset,
        maxPrice: MAX_CASE_PRICE,
      });
    }

    // the category is how players ask for these: not one case is called "Touhou", they are
    // Lunatic and Nuclear and The Special Package, and typing the series has to find them
    if (search) {
      const like = { $regex: escapeRegex(search), $options: "i" };
      filter.$or = [{ title: like }, { category: like }];
    }

    const found = await Case.find(filter, { title: 1, price: 1, image: 1, category: 1 })
      .sort({ price: 1 })
      .limit(CASE_CHOICES * 2)
      .lean();

    let ordered = found;
    const discordId = String(req.query.discordId || "");
    if (!search && discordId) {
      const user = await User.findOne({ discordId }, { _id: 1 }).lean();
      if (user) {
        // rolls carry the case and are already indexed on user and time, and they expire
        // themselves, so "recently opened" costs one bounded lookup and no new storage
        const recent = await Roll.find({ userId: user._id, game: "case" }, { caseId: 1 })
          .sort({ createdAt: -1 })
          .limit(40)
          .lean();
        const rank = new Map();
        for (const roll of recent) {
          const key = String(roll.caseId);
          if (!rank.has(key)) rank.set(key, rank.size);
        }
        ordered = [...found].sort(
          (a, b) => (rank.has(String(a._id)) ? rank.get(String(a._id)) : 999) -
                    (rank.has(String(b._id)) ? rank.get(String(b._id)) : 999)
        );
      }
    }

    res.json({ cases: ordered.slice(0, CASE_CHOICES).map(publicCase), maxPrice: MAX_CASE_PRICE });
  } catch (err) {
    console.error("discord cases:", err.message);
    res.status(500).json({ message: "Could not load the cases" });
  }
});

// a spin for somebody with no account. it draws on the case's real committed odds so the
// answer is honest, consumes no nonce, stores nothing and hands nothing over. the point
// is to show what the game is, and the bot must say plainly that the item was not kept.
router.get("/preview/:caseId", botOnly, async (req, res) => {
  try {
    const one = await Case.findById(req.params.caseId).populate("items");
    if (!one) return res.status(404).json({ message: "Case not found" });
    if ((one.price || 0) > MAX_CASE_PRICE) return res.status(403).json({ message: "That case is site only" });

    let rangeTable = one.rangeTable;
    if (!rangeTable || !rangeTable.length) rangeTable = buildRangeTable(one).rangeTable;

    // not provably fair, and it does not need to be: nothing is won, so there is nothing
    // to prove. the odds are the case's own, which is the part that has to be true.
    const drawn = pickFromRanges(crypto.randomInt(1, TOTAL + 1), rangeTable);
    const item = one.items.find((it) => String(it._id) === String(drawn.itemId));
    if (!item) return res.status(500).json({ message: "Case has no items" });

    res.json({
      kept: false,
      case: publicCase(one),
      item: {
        name: item.name,
        image: item.image,
        rarity: item.rarity,
        value: sellValue(item.baseValue),
      },
      reel: one.items.slice(0, 16).map((it) => ({ name: it.name, rarity: it.rarity })),
    });
  } catch (err) {
    console.error("discord preview:", err.message);
    res.status(500).json({ message: "Could not spin that case" });
  }
});

const boostsOf = (value) => (/^\d{1,4}$/.test(String(value)) ? Number(value) : null);

// what a day of drops is worth at this many boosts, for the bot to spread them over
router.get("/coupons", botOnly, (req, res) => {
  const boosts = boostsOf(req.query.boosts);
  if (boosts === null) return res.status(400).json({ message: "Missing boosts" });
  res.json(coupons.dropTerms(boosts));
});

// the daily coupon drop. the terms are the server's own, so the bot only says when and how many boosts there are
router.post("/coupons", botOnly, async (req, res) => {
  try {
    const boosts = boostsOf(req.body && req.body.boosts);
    if (boosts === null) return res.status(400).json({ message: "Missing boosts" });
    const r = await coupons.drop(boosts);
    res.status(r.code).json(r.body);
  } catch (err) {
    console.error("discord coupon:", err.message);
    res.status(500).json({ message: "Could not drop a coupon" });
  }
});

// the daily raffle. the bot posts it and reads who wears the server tag; the site holds the entries, picks the winner and pays
const raffleRoute = (run) => async (req, res) => {
  try {
    const r = await run(req.body || {});
    res.status(r.code).json(r.body);
  } catch (err) {
    console.error("discord raffle:", err.message);
    res.status(500).json({ message: "Could not run the raffle" });
  }
};
const isSnowflake = (id) => /^\d{5,25}$/.test(String(id || ""));
const badRaffle = { code: 400, body: { message: "Missing raffleId, discordId or tagged" } };

router.get("/raffle", botOnly, raffleRoute(() => raffle.state()));
router.post("/raffle/open", botOnly, raffleRoute(() => raffle.open()));
router.post("/raffle/cancel", botOnly, raffleRoute(({ raffleId }) => (mongoose.isValidObjectId(raffleId) ? raffle.cancel(String(raffleId)) : badRaffle)));
router.post("/raffle/enter", botOnly, raffleRoute(({ raffleId, discordId }) =>
  mongoose.isValidObjectId(raffleId) && isSnowflake(discordId) ? raffle.enter(String(raffleId), String(discordId)) : badRaffle
));
router.post("/raffle/draw", botOnly, raffleRoute(({ raffleId, tagged }) =>
  mongoose.isValidObjectId(raffleId) && Array.isArray(tagged) ? raffle.draw(String(raffleId), tagged.map(String)) : badRaffle
));
router.post("/raffle/posted", botOnly, raffleRoute(({ raffleId, messageId }) =>
  mongoose.isValidObjectId(raffleId) && (!messageId || isSnowflake(messageId)) ? raffle.posted(String(raffleId), messageId && String(messageId)) : badRaffle
));

// the real thing, for a linked account, through the same path the site uses
router.post("/open", botOnly, async (req, res) => {
  try {
    const discordId = String((req.body && req.body.discordId) || "");
    const interactionId = String((req.body && req.body.interactionId) || "");
    const caseId = String((req.body && req.body.caseId) || "");
    // `|| 1` would turn a zero into a one, which is the one bad quantity that looks fine
    const asked = req.body ? req.body.quantity : undefined;
    const quantity = asked === undefined || asked === null ? 1 : Number(asked);
    if (!discordId || !interactionId || !caseId) {
      return res.status(400).json({ message: "Missing discordId, interactionId or caseId" });
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_PER_OPEN) {
      return res.status(400).json({ message: `Open between 1 and ${MAX_PER_OPEN} at a time` });
    }

    const user = await User.findOne(visible({ discordId }), { password: 0, inventory: 0 });
    // flagged rather than left to the wording: the bot spins a demo for somebody with no
    // account, and must not do that for a case that simply does not exist
    if (!user) return res.status(404).json({ message: "Not linked", notLinked: true });

    const one = await Case.findById(caseId, { price: 1, title: 1 }).lean();
    if (!one) return res.status(404).json({ message: "Case not found" });
    if ((one.price || 0) > MAX_CASE_PRICE) {
      return res.status(403).json({ message: "That case can only be opened on the site" });
    }

    // claim the interaction before charging. the unique index is what makes this a claim
    // rather than a check, so a replayed interaction loses the race instead of charging.
    try {
      await DiscordOpen.create({ interactionId, userId: user._id });
    } catch (err) {
      if (err && err.code === 11000) return res.status(409).json({ message: "Already opened", duplicate: true });
      throw err;
    }

    const result = await openCase({ user, caseId, quantity, source: "discord" });
    if (!result.ok) {
      // it never happened, so the interaction is free to be tried again
      await DiscordOpen.deleteOne({ interactionId }).catch(() => {});
      return res.status(result.status).json({ message: result.message });
    }

    // the standing is what makes somebody else in the channel want to compete, and the
    // sweep has just been told about this drop, so it costs one small projection
    const standing = await User.findById(user._id, { fanRank: 1 }).lean();
    const pulled = new Set(result.items.map((item) => item.name));
    const fanRank =
      standing && standing.fanRank && standing.fanRank.name && pulled.has(standing.fanRank.name)
        ? { name: standing.fanRank.name, count: standing.fanRank.count, rank: standing.fanRank.rank, fans: standing.fanRank.fans }
        : null;

    res.json({
      case: { id: one._id, title: one.title, price: one.price || 0 },
      cost: result.cost,
      walletBalance: result.walletBalance,
      level: result.level,
      fanRank,
      // what the bot spins past on the way to the answer. the rarity rides along so the
      // reel can be coloured: seeing a gold name walk toward the marker is the whole thrill
      reel: (result.caseData.items || []).slice(0, 16).map((item) => ({ name: item.name, rarity: item.rarity })),
      items: result.items.map((item) => ({
        name: item.name,
        image: item.image,
        rarity: item.rarity,
        value: item.sellValue,
        rollId: item.rollId,
      })),
    });
  } catch (err) {
    console.error("discord open:", err.message);
    res.status(500).json({ message: "Could not open that case" });
  }
});

router.get("/showcase/:discordId", botOnly, async (req, res) => {
  try {
    const user = await User.findOne(visible({ discordId: String(req.params.discordId) }), CARD_FIELDS).lean();
    if (!user) return res.status(404).json({ message: "Not linked" });
    res.json(publicCard(user));
  } catch (err) {
    console.error("discord showcase:", err.message);
    res.status(500).json({ message: "Could not load that player" });
  }
});

// one board, narrowed to the players who use the bot in this server. the board document
// already carries its top rows, so this reads one small document and one id lookup.
router.get("/topfan/:name", botOnly, async (req, res) => {
  try {
    const guildId = String(req.query.guild || "");
    if (!guildId) return res.status(400).json({ message: "Missing guild" });

    const escaped = escapeRegex(req.params.name);
    const board = await FanBoard.findOne(
      { name: new RegExp("^" + escaped + "$", "i") },
      { name: 1, image: 1, rarity: 1, ranks: 1, fanCount: 1, topCount: 1 }
    ).lean();
    if (!board) return res.status(404).json({ message: "No such character" });

    const rows = board.ranks || [];
    const card = {
      name: board.name,
      image: board.image,
      rarity: board.rarity,
      global: board.topCount || 0,
      fanCount: board.fanCount || 0,
    };
    if (!rows.length) return res.json({ ...card, ranks: [] });

    // capped by RANKS_KEPT on the board, so this $in stays bounded whatever the playerbase does
    const here = await User.find(
      visible({ _id: { $in: rows.map((row) => row.userId) }, discordGuilds: guildId }),
      { _id: 1, discordName: 1 }
    ).lean();
    const mine = new Map(here.map((row) => [String(row._id), row.discordName || null]));

    res.json({
      ...card,
      ranks: rows
        .filter((row) => mine.has(String(row.userId)))
        .slice(0, BOARD_ROWS)
        .map((row) => ({
          userId: row.userId,
          username: row.username,
          level: row.level || 0,
          count: row.count || 0,
          discordName: mine.get(String(row.userId)),
        })),
    });
  } catch (err) {
    console.error("discord topfan:", err.message);
    res.status(500).json({ message: "Could not load that board" });
  }
});

// who in this server is worth beating. sorted on fields the fandom sweep already
// materialised, so nothing here counts an inventory.
router.get("/leaderboard", botOnly, async (req, res) => {
  try {
    const guildId = String(req.query.guild || "");
    if (!guildId) return res.status(400).json({ message: "Missing guild" });
    const sort = String(req.query.sort || "level");

    const order =
      sort === "collection"
        ? { "collectionRank.distinct": -1, "collectionRank.total": -1 }
        : { level: -1, xp: -1 };

    const rows = await User.find(visible({ discordGuilds: guildId }), CARD_FIELDS)
      .sort(order)
      .limit(BOARD_ROWS)
      .lean();

    res.json({ sort, players: rows.map(publicCard) });
  } catch (err) {
    console.error("discord leaderboard:", err.message);
    res.status(500).json({ message: "Could not load the leaderboard" });
  }
});

// attached rather than routed: index.js mounts it ahead of the api-key gate
router.oauthCallback = oauthCallback;

module.exports = router;
