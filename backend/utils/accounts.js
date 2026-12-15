const mongoose = require("mongoose");

// system accounts are bare ObjectId constants, never User docs, so they cannot leak
// into topPlayers / ranking / the leaderboard cron, which all query the User collection
const HOUSE = new mongoose.Types.ObjectId("000000000000000000000000"); // edge revenue
const MINT = new mongoose.Types.ObjectId("000000000000000000000001"); // issuance faucet
const ESCROW = new mongoose.Types.ObjectId("000000000000000000000002"); // buy-order float
const GENESIS = new mongoose.Types.ObjectId("000000000000000000000003"); // pre-ledger plug

const SYSTEM_IDS = [HOUSE, MINT, ESCROW, GENESIS].map(String);
const isSystemAccount = (id) => SYSTEM_IDS.includes(String(id));

// the account a movement settles against, keyed by transaction type. market trades are
// player to player and self-balance across their own legs, so they carry no counterparty.
const COUNTERPARTY_FOR_TYPE = {
  signup: MINT,
  bonus: MINT,
  mission_reward: MINT,
  game_credit: MINT, // the tenth on top of a pot claim, locked to one game until it is played
  game_credit_expired: MINT, // that tenth left unplayed past its clock, going back where it came from
  referral_bonus: MINT,
  referral_milestone: MINT,
  ad_reward: MINT, // KP printed against outside ad revenue
  shop_purchase: MINT, // an unlock from daisu's shop: the KP leaves circulation and buys only the feature
  arcade_reward: MINT, // a solved daily halo, paid once a day
  coupon: MINT, // a code dropped on discord or made in the backoffice
  raffle: MINT, // the daily raffle on discord

  referral_commission: HOUSE, // the house shares its edge with the affiliate
  leaderboard_prize: HOUSE, // rakeback: the daily board pays out of the edge it measures
  rain_payout: HOUSE, // the same rakeback, split between whoever was in the room for it
  admin_adjust: MINT,
  case_open: HOUSE,
  slot_bet: HOUSE,
  slot_win: HOUSE,
  plinko_bet: HOUSE,
  plinko_win: HOUSE,
  crash_bet: HOUSE,
  crash_cashout: HOUSE,
  crash_refund: HOUSE,
  coinflip_bet: HOUSE,
  coinflip_win: HOUSE,
  coinflip_refund: HOUSE,
  battle_entry: HOUSE,
  battle_refund: HOUSE,
  blackjack_bet: HOUSE,
  blackjack_win: HOUSE,
  blackjack_push: HOUSE,
  blackjack_refund: HOUSE,
  dice_bet: HOUSE,
  dice_win: HOUSE,
  mines_bet: HOUSE,
  mines_win: HOUSE,
  hilo_bet: HOUSE,
  hilo_win: HOUSE,
  scratch_bet: HOUSE,
  scratch_win: HOUSE,
  lottery_ticket: HOUSE,
  lottery_win: HOUSE,
  lottery_refund: HOUSE,
  item_sell: HOUSE,
  // the house is the counterparty for every prediction trade, which is what the overround
  // pays for: there is no other player on the other side of the fill
  prediction_buy: HOUSE,
  prediction_sell: HOUSE,
  prediction_payout: HOUSE,
  prediction_refund: HOUSE,
  market_order: ESCROW,
  market_order_refund: ESCROW,
  opening_balance: GENESIS,
};

module.exports = {
  HOUSE,
  MINT,
  ESCROW,
  GENESIS,
  SYSTEM_IDS,
  isSystemAccount,
  COUNTERPARTY_FOR_TYPE,
};
