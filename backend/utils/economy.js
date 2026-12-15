const mongoose = require("mongoose");
const User = require("../models/User");
const Transaction = require("../models/Transaction");
const { COUNTERPARTY_FOR_TYPE, MINT } = require("./accounts");
const { GAME_OF_BET, creditHeld, creditLive } = require("./pot");

const { xpForLevel, levelFromXp, XP_GAME_OF_BET, xpGain, xpGainExpr } = require("./xpCurve");

// canonical transaction types, so every ledger write uses the same labels
const TX = {
  SIGNUP: "signup",
  BONUS: "bonus",
  GAME_CREDIT: "game_credit", // the extra tenth of a pot claim, spendable on one game only
  GAME_CREDIT_EXPIRED: "game_credit_expired", // a bonus not played in time, burned back to the mint
  CASE_OPEN: "case_open",
  SLOT_BET: "slot_bet",
  SLOT_WIN: "slot_win",
  PLINKO_BET: "plinko_bet",
  PLINKO_WIN: "plinko_win",
  CRASH_BET: "crash_bet",
  CRASH_CASHOUT: "crash_cashout",
  CRASH_REFUND: "crash_refund", // stake returned when a restart voids a live round
  COINFLIP_BET: "coinflip_bet",
  COINFLIP_WIN: "coinflip_win",
  COINFLIP_REFUND: "coinflip_refund", // stake returned when a restart voids a live round
  BATTLE_ENTRY: "battle_entry",
  BATTLE_REFUND: "battle_refund",
  BLACKJACK_BET: "blackjack_bet",
  BLACKJACK_WIN: "blackjack_win",
  BLACKJACK_PUSH: "blackjack_push", // stake returned on a tie, not a win
  BLACKJACK_REFUND: "blackjack_refund", // stake returned when a deal is voided
  DICE_BET: "dice_bet",
  DICE_WIN: "dice_win",
  MINES_BET: "mines_bet",
  MINES_WIN: "mines_win",
  HILO_BET: "hilo_bet",
  HILO_WIN: "hilo_win",
  SCRATCH_BET: "scratch_bet", // one row per stack of tickets, meta.quantity says how many
  SCRATCH_WIN: "scratch_win",
  LOTTERY_TICKET: "lottery_ticket", // one row per purchase of tickets in a draw, meta.quantity says how many
  LOTTERY_WIN: "lottery_win", // one row per player per settled draw, every winning ticket summed
  LOTTERY_REFUND: "lottery_refund", // tickets paid for after their draw had closed
  // the house is the counterparty for every prediction trade, so all four settle against
  // it and the overround is where the edge comes from
  PREDICTION_BUY: "prediction_buy",
  PREDICTION_SELL: "prediction_sell",
  PREDICTION_PAYOUT: "prediction_payout",
  PREDICTION_REFUND: "prediction_refund", // a market voided rather than resolved
  MARKET_BUY: "market_buy",
  MARKET_SALE: "market_sale",
  MARKET_FEE: "market_fee", // the house cut on a settled trade, credited to HOUSE
  MARKET_ORDER: "market_order", // KP escrowed when a buy order is placed
  MARKET_ORDER_REFUND: "market_order_refund", // escrow returned on cancel
  MARKET_ORDER_FILL: "market_order_fill", // escrow paid out to a seller on a fill
  ITEM_SELL: "item_sell",
  ADMIN_ADJUST: "admin_adjust",
  MISSION_REWARD: "mission_reward",
  SHOP_PURCHASE: "shop_purchase", // an item from daisu's shop, which opens a feature and nothing else
  REFERRAL_BONUS: "referral_bonus", // one-time signup bonus, both sides of a referral
  REFERRAL_COMMISSION: "referral_commission", // the referrer's cut of referred wagers
  REFERRAL_MILESTONE: "referral_milestone", // one-time payout when a referee reaches level 10
  AD_REWARD: "ad_reward", // KP paid for a completed rewarded ad view
  ARCADE_REWARD: "arcade_reward", // a solved daily arcade puzzle
  COUPON: "coupon", // a redeemed coupon code, once per account
  RAFFLE: "raffle", // the daily raffle on discord, one winner a day
  LEADERBOARD_PRIZE: "leaderboard_prize", // a daily leaderboard placing, paid out of the house edge
  RAIN_PAYOUT: "rain_payout", // a share of the rain pool, paid out of the house edge like the board
  OPENING: "opening_balance", // the pre-ledger balance, booked once against genesis
};

// every KP put at risk on a game; missions and referral commission both count these
const STAKE_TYPES = [TX.CRASH_BET, TX.COINFLIP_BET, TX.SLOT_BET, TX.PLINKO_BET, TX.BLACKJACK_BET, TX.DICE_BET, TX.MINES_BET, TX.HILO_BET, TX.SCRATCH_BET, TX.LOTTERY_TICKET, TX.BATTLE_ENTRY, TX.CASE_OPEN, TX.PREDICTION_BUY];

// the ladder lives in xpCurve.js; these names are what the rest of the code calls
const calculateXPForLevel = xpForLevel;
const calculateLevelFromXp = levelFromXp;

// whether the connected mongo supports multi-document transactions, probed at boot.
// production is Atlas (a replica set) and always does; a standalone dev mongod does not.
let txSupported = false;
function setTransactionsSupported(v) { txSupported = Boolean(v); }
function transactionsSupported() { return txSupported; }

// true on a replica set or a mongos, the topologies where transactions work
async function probeTransactions() {
  try {
    const info = await mongoose.connection.db.admin().command({ hello: 1 });
    return Boolean(info.setName || info.msg === "isdbgrid");
  } catch (err) {
    return false;
  }
}

// labels mongo puts on an error to say what is safe to do about it. a transaction that
// aborted on a write conflict committed nothing, so running the whole thing again is safe.
// an unknown commit result is deliberately NOT retried: that one may already have landed.
const LABELS = ["TransientTransactionError", "UnknownTransactionCommitResult", "RetryableWriteError"];
const labelsOf = (err) =>
  err && typeof err.hasErrorLabel === "function" ? LABELS.filter((l) => err.hasErrorLabel(l)) : [];
const isTransient = (err) => labelsOf(err).includes("TransientTransactionError");

// one line instead of a thirty-line driver stack. the code and the labels are what say
// whether this was ordinary contention or something new.
function describeMoneyError(err) {
  if (!err) return "unknown";
  const labels = labelsOf(err);
  return [err.codeName || err.name, err.code ? `code=${err.code}` : null, labels.length ? `labels=${labels.join(",")}` : null, String(err.message || "").slice(0, 140)]
    .filter(Boolean)
    .join(" ");
}

const RETRY_ATTEMPTS = 4;
// jittered, so a burst of bets that collided once does not line up and collide again
const backoff = (attempt) =>
  new Promise((resolve) => setTimeout(resolve, 10 * 2 ** attempt + Math.floor(Math.random() * 25)));

// run a money operation atomically when transactions are available, else best-effort
// without a session. prod always has them, so prod gets the guarantee.
//
// withTransaction retries a conflict on its own, but production has shown it giving up
// anyway under bursts of bets on one wallet, and what the caller gets back then is a null
// it cannot tell apart from an empty balance. a fresh session per attempt is the belt to
// that braces: nothing committed, so the retry cannot double anything.
async function runAtomic(fn) {
  if (!txSupported) return fn(null);
  let lastError;
  for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt++) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } catch (err) {
      lastError = err;
      if (!isTransient(err)) throw err;
    } finally {
      await session.endSession();
    }
    if (attempt < RETRY_ATTEMPTS - 1) await backoff(attempt);
  }
  throw lastError;
}

// append a balance-history entry. inside a transaction a failed row must abort the
// money move, so it throws; without one it stays best-effort and swallows.
async function recordTransaction({ userId, type, direction, amount, balanceAfter, meta, counterparty }, session = null) {
  if (!userId || !amount) return null;
  const other = counterparty !== undefined ? counterparty : COUNTERPARTY_FOR_TYPE[type];
  const doc = {
    userId,
    type: type || (direction === "debit" ? "charge" : "credit"),
    direction,
    amount: Math.abs(amount),
    balanceAfter,
    counterparty: other,
    meta: meta || {},
  };
  if (session) {
    const [row] = await Transaction.create([doc], { session });
    return row;
  }
  try {
    return await Transaction.create(doc);
  } catch (err) {
    console.error("recordTransaction failed:", err);
    return null;
  }
}

// any account's balance derived from the ledger: each row is a transfer between userId
// and counterparty, so the two sides read its signed amount oppositely
async function accountBalance(accountId) {
  const id = new mongoose.Types.ObjectId(String(accountId));
  const [row] = await Transaction.aggregate([
    // required here: the fold reads this module's TX at load
    ...(await require("./ledgerDays").stream({ $or: [{ userId: id }, { counterparty: id }] })),
    {
      $group: {
        _id: null,
        bal: {
          $sum: {
            $cond: [
              { $eq: ["$userId", id] },
              { $cond: [{ $eq: ["$direction", "credit"] }, "$amount", { $multiply: ["$amount", -1] }] },
              { $cond: [{ $eq: ["$direction", "credit"] }, { $multiply: ["$amount", -1] }, "$amount"] },
            ],
          },
        },
      },
    },
  ]);
  return row ? row.bal : 0;
}

// total KP in circulation is everything the mint has issued and not taken back
async function ledgerSupply() {
  return -(await accountBalance(MINT));
}

// what a wallet write hands back. never the inventory: a deep one is two megabytes, and
// returning it made a single bet a twenty-second write on a 100 KB/s link.
const WITHOUT_INVENTORY = { inventory: 0 };

// the xp a stake earns is multiplied by the account's boosts inside the write, so a purchase counts from the next bet
async function takeStake(userId, cost, game, awardXp, session) {
  const set = { walletBalance: { $subtract: ["$walletBalance", cost] } };
  if (awardXp) set.xp = { $add: [{ $ifNull: ["$xp", 0] }, xpGainExpr(cost, game)] };
  const user = await User.findOneAndUpdate(
    { _id: userId, walletBalance: { $gte: cost } },
    [{ $set: set }],
    { new: true, projection: WITHOUT_INVENTORY, session }
  );
  return { user, drawn: 0 };
}

// a stake on a game that takes pot credit: the credit for that game goes first and the wallet covers the rest, in one write; the pipeline is what makes the split atomic, and since it hands back the pre-image, the values the caller reads are set here from it
async function takeStakeWithCredit(userId, cost, game, awardXp, session) {
  const path = `gameCredits.${game}`;
  const now = new Date();
  const stored = { $ifNull: [`$${path}`, 0] };
  // expired credit stays on the document for the next take to burn; it just pays for nothing
  const live = { $gt: [{ $ifNull: [`$gameCreditsExpireAt.${game}`, new Date(0)] }, now] };
  const credit = { $cond: [live, stored, 0] };
  const drawn = { $min: [credit, cost] };
  const set = {
    walletBalance: { $subtract: ["$walletBalance", { $subtract: [cost, drawn] }] },
    [path]: { $subtract: [stored, drawn] },
  };
  if (awardXp) set.xp = { $add: [{ $ifNull: ["$xp", 0] }, xpGainExpr(cost, game)] };
  const user = await User.findOneAndUpdate(
    { _id: userId, $expr: { $gte: [{ $add: ["$walletBalance", credit] }, cost] } },
    [{ $set: set }],
    { new: false, projection: WITHOUT_INVENTORY, session }
  );
  if (!user) return { user: null, drawn: 0 };
  const held = creditHeld(user, game);
  const taken = Math.min(creditLive(user, game, now), cost);
  user.walletBalance -= cost - taken;
  if (awardXp) user.xp = (user.xp || 0) + xpGain(cost, game, user.xpBoost);
  user.gameCredits = { ...(user.gameCredits || {}), [game]: held - taken };
  return { user, drawn: taken };
}

// debit `cost` if the balance covers it, with its ledger row in the same transaction:
// a failed row rolls the charge back and returns null, like insufficient funds
async function chargeUser(userId, cost, { awardXp = true, type, meta, counterparty, session } = {}) {
  const body = async (s) => {
    const game = GAME_OF_BET[type];
    const { user, drawn } = game
      ? await takeStakeWithCredit(userId, cost, game, awardXp, s)
      : await takeStake(userId, cost, XP_GAME_OF_BET[type] || null, awardXp, s);
    if (!user) return null;

    // a level only ever goes up: the ladder can change under an account, its standing cannot
    if (awardXp) {
      const newLevel = calculateLevelFromXp(user.xp);
      if (newLevel > (user.level || 0)) {
        user.level = newLevel;
        await User.updateOne({ _id: userId }, { $set: { level: newLevel } }, { session: s });
      }
    }

    await recordTransaction(
      {
        userId,
        type,
        direction: "debit",
        amount: cost,
        balanceAfter: user.walletBalance,
        meta: drawn ? { ...(meta || {}), credit: drawn } : meta,
        counterparty,
      },
      s
    );
    return user;
  };

  // joining a caller's transaction: let a failure propagate so their whole op aborts
  if (session) return body(session);
  try {
    const user = await runAtomic(body);
    // the level may have crossed the referral milestone; lazy require breaks the cycle
    if (user && awardXp) {
      require("./referrals").maybePayReferralMilestone(userId, user.level, user).catch(() => {});
    }
    return user;
  } catch (err) {
    console.error(`chargeUser rolled back [${type || "charge"}]:`, describeMoneyError(err));
    return null;
  }
}

// atomically credit winnings to the wallet (and weekly winnings). the credit and its
// ledger row commit together; a failed row rolls the credit back and returns null.
async function creditUser(userId, amount, winnings = 0, { type, meta, counterparty, session } = {}) {
  const body = async (s) => {
    const user = await User.findByIdAndUpdate(
      userId,
      { $inc: { walletBalance: amount, weeklyWinnings: winnings } },
      { new: true, projection: WITHOUT_INVENTORY, session: s }
    );
    if (!user) return null;

    await recordTransaction(
      { userId, type, direction: "credit", amount, balanceAfter: user.walletBalance, meta, counterparty },
      s
    );
    return user;
  };

  // joining a caller's transaction: let a failure propagate so their whole op aborts
  if (session) return body(session);
  try {
    return await runAtomic(body);
  } catch (err) {
    console.error(`creditUser rolled back [${type || "credit"}]:`, describeMoneyError(err));
    return null;
  }
}

// grant xp without touching the wallet, then recompute the derived level.
// kept separate from chargeUser so xp can be awarded only after an action
// commits (a wallet refund then has no xp to reverse).
async function awardXp(userId, xpAmount) {
  if (!xpAmount) return null;
  const user = await User.findByIdAndUpdate(
    userId,
    { $inc: { xp: xpAmount } },
    { new: true, projection: WITHOUT_INVENTORY }
  );
  if (!user) return null;
  return raiseLevel(userId, user);
}

// the xp of a stake that has already settled, at the account's boosts like a bet's own; for a game whose xp waits on the outcome
async function awardStakeXp(userId, cost, game) {
  if (!(cost > 0)) return null;
  const user = await User.findOneAndUpdate(
    { _id: userId },
    [{ $set: { xp: { $add: [{ $ifNull: ["$xp", 0] }, xpGainExpr(cost, game)] } } }],
    { new: true, projection: { xp: 1, level: 1 } }
  );
  if (!user) return null;
  return raiseLevel(userId, user);
}

async function raiseLevel(userId, user) {
  const newLevel = calculateLevelFromXp(user.xp);
  if (newLevel > (user.level || 0)) {
    user.level = newLevel;
    await User.updateOne({ _id: userId }, { $set: { level: newLevel } });
    require("./referrals").maybePayReferralMilestone(userId, newLevel).catch(() => {});
  }
  return user;
}

module.exports = {
  calculateXPForLevel,
  calculateLevelFromXp,
  recordTransaction,
  chargeUser,
  creditUser,
  awardXp,
  awardStakeXp,
  accountBalance,
  ledgerSupply,
  runAtomic,
  WITHOUT_INVENTORY,
  isTransient,
  describeMoneyError,
  probeTransactions,
  setTransactionsSupported,
  transactionsSupported,
  TX,
  STAKE_TYPES,
};
