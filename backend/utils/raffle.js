const crypto = require("crypto");
const Raffle = require("../models/Raffle");
const User = require("../models/User");
const { creditUser, runAtomic, TX } = require("./economy");
const { getIo } = require("./realtime");
const { visible } = require("./visibility");
const limits = require("./limits");

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// a raffle opened late still runs this long, so one is never open for a few minutes only
const MIN_OPEN_MS = 12 * HOUR_MS;
// also what bounds the list kept on the document
const MAX_ENTRANTS = 5000;

const envWhole = (name, fallback, min, max) => {
  const n = Number(process.env[name] || fallback);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

// set here and never by the bot, so a leaked bot secret can only raffle what this allows, once a day
const terms = () => ({
  amount: envWhole("RAFFLE_AMOUNT", 5000, 1, 100000),
  hour: envWhole("RAFFLE_HOUR_UTC", 18, 0, 23),
  rest: envWhole("RAFFLE_REST_DAYS", 3, 0, 30),
});

// the first draw hour at or after `at`
function drawAfter(at, hour = terms().hour) {
  const today = Math.floor(at / DAY_MS) * DAY_MS + hour * HOUR_MS;
  return new Date(today >= at ? today : today + DAY_MS);
}

const summary = (r) =>
  r && {
    id: String(r._id),
    amount: r.amount,
    closesAt: r.closesAt,
    settledAt: r.settledAt || null,
    winner: r.winner ? { discordId: r.winner.discordId, username: r.winner.username } : null,
    entrants: r.entrants || [],
    messageId: r.messageId || null,
    announcedAt: r.announcedAt || null,
  };

const refuse = (code, reason, message) => ({ code, body: { message, reason } });
const latest = () => Raffle.findOne({}).sort({ closesAt: -1 }).lean();

const state = async () => ({ code: 200, body: { raffle: summary(await latest()) } });

async function open(now = new Date()) {
  const last = await latest();
  if (last && !last.settledAt) return refuse(409, "open", "A raffle is already open");
  const { amount, hour } = terms();
  const closesAt = drawAfter(now.getTime() + MIN_OPEN_MS, hour);
  try {
    const doc = await Raffle.create({ day: closesAt.toISOString().slice(0, 10), amount, closesAt });
    return { code: 201, body: summary(doc) };
  } catch (e) {
    if (e && e.code === 11000) return refuse(409, "open", "That day already has its raffle");
    throw e;
  }
}

// takes back an open raffle nobody has entered, for when the server tag goes and nobody can. its day is free again if the tag returns
async function cancel(raffleId) {
  const done = await Raffle.deleteOne({ _id: raffleId, settledAt: null, entrants: { $size: 0 } });
  return done.deletedCount ? { code: 200, body: { ok: true } } : refuse(409, "entered", "That raffle has entries or is over");
}

// the winners of the last few raffles, who sit out unless nobody else is left
async function resting(closesAt) {
  const { rest } = terms();
  if (!rest) return new Set();
  const rows = await Raffle.find({ settledAt: { $ne: null }, closesAt: { $lt: closesAt } }, { winner: 1 }).sort({ closesAt: -1 }).limit(rest).lean();
  return new Set(rows.filter((r) => r.winner).flatMap((r) => [String(r.winner.userId), r.winner.discordId]));
}

const isResting = (set, user) => set.has(String(user._id)) || set.has(user.discordId);

async function enter(raffleId, discordId, now = new Date()) {
  const user = await User.findOne(visible({ discordId }), { username: 1, discordId: 1, limited: 1 }).lean();
  if (!user) return refuse(404, "notLinked", "Not linked");
  const locked = limits.lockFor(user);
  if (locked) return { code: 403, body: locked };

  const raffle = await Raffle.findOneAndUpdate(
    { _id: raffleId, settledAt: null, closesAt: { $gt: now }, entrants: { $ne: discordId }, [`entrants.${MAX_ENTRANTS - 1}`]: { $exists: false } },
    { $push: { entrants: discordId } },
    { new: true, projection: { closesAt: 1 } }
  ).lean();
  if (!raffle) {
    const already = await Raffle.exists({ _id: raffleId, settledAt: null, closesAt: { $gt: now }, entrants: discordId });
    return already ? refuse(409, "already", "You are already in") : refuse(410, "closed", "That raffle is closed");
  }
  return { code: 200, body: { entered: true, closesAt: raffle.closesAt, resting: isResting(await resting(raffle.closesAt), user) } };
}

// `tagged` is who the bot still counts: whoever wears the server tag now, or everyone once the server has lost it. the pick, the record
// and the credit are one transaction, and the settledAt guard is what makes a repeated draw answer with the first one's winner
async function draw(raffleId, tagged, now = new Date()) {
  const raffle = await Raffle.findById(raffleId).lean();
  if (!raffle) return refuse(404, "unknown", "No such raffle");
  if (raffle.settledAt) return { code: 200, body: summary(raffle) };
  if (raffle.closesAt > now) return refuse(409, "early", "That raffle is still open");

  const wearing = new Set(tagged);
  const ids = raffle.entrants.filter((id) => wearing.has(id));
  const users = ids.length ? await User.find(visible({ discordId: { $in: ids } }), { username: 1, discordId: 1, limited: 1 }).lean() : [];
  const able = users.filter((u) => !limits.lockFor(u));
  const rest = await resting(raffle.closesAt);
  const fresh = able.filter((u) => !isResting(rest, u));
  const pool = fresh.length ? fresh : able;
  const won = pool.length ? pool[crypto.randomInt(pool.length)] : null;

  const result = await runAtomic(async (session) => {
    const settled = await Raffle.findOneAndUpdate(
      { _id: raffle._id, settledAt: null },
      { $set: { settledAt: now, winner: won ? { userId: won._id, discordId: won.discordId, username: won.username } : null } },
      { new: true, session }
    ).lean();
    if (!settled) return null;
    if (!won) return { settled };
    const paid = await creditUser(won._id, raffle.amount, 0, { type: TX.RAFFLE, meta: { raffleId: raffle._id, day: raffle.day }, session });
    if (!paid) throw new Error("raffle credit failed");
    return { settled, paid };
  });
  if (!result) return { code: 200, body: summary(await Raffle.findById(raffleId).lean()) };

  const io = getIo();
  if (io && result.paid) {
    io.to(String(won._id)).emit("userDataUpdated", { walletBalance: result.paid.walletBalance, xp: result.paid.xp, level: result.paid.level });
  }
  return { code: 200, body: summary(result.settled) };
}

// the bot says which of its two posts is up: the open one, with its message id, or the winner's
async function posted(raffleId, messageId, now = new Date()) {
  const set = messageId ? { messageId } : { announcedAt: now };
  const done = await Raffle.updateOne({ _id: raffleId }, { $set: set });
  return done.matchedCount ? { code: 200, body: { ok: true } } : refuse(404, "unknown", "No such raffle");
}

module.exports = { terms, state, open, cancel, enter, draw, posted };
