const uuid = require('uuid');
const mongoose = require("mongoose");

const UserSchema = new mongoose.Schema({
  googleId: {
    type: String,
  },
  username: {
    type: String,
    required: true,
    unique: true,
  },
  // the profile url. reminted when the name changes, with the one it replaces kept in
  // pastSlugs so a shared link still lands. absent when the name has no latin letters in
  // it, and the id is used then.
  slug: {
    type: String,
  },
  // every name and url this account has worn. held rather than freed: whoever took the old
  // name back would inherit the chat lines still signed with it.
  pastNames: [String],
  pastSlugs: [String],
  usernameChangedAt: {
    type: Date,
  },
  email: {
    type: String,
    required: true,
    unique: true,
  },
  password: {
    type: String,
  },
  // bumped to invalidate every token issued so far (logout everywhere, password change)
  tokenVersion: {
    type: Number,
    default: 0,
  },
  walletBalance: {
    type: Number,
    default: 200,
  },
  inventory: [
    {
      uniqueId: {
        type: String,
        default: () => uuid.v4(),
      },
      _id: mongoose.Schema.Types.ObjectId,
      name: String,
      image: String,
      rarity: String,
      case: mongoose.Schema.Types.ObjectId,
      createdAt: {
        type: Date,
        default: Date.now,
      },
    },
  ],
  fixedItem: {
    // the character, not the item: pinning an alt outfit makes you a fan of the person, so
    // this holds the base name and every board lookup keeps working off the same index
    name: String,
    // which outfit was pinned, when it was not the base one. display only
    variant: String,
    image: String,
    rarity: String,
    description: String,
  },
  // when the current character was pinned, so a tie on a fan board goes to whoever
  // committed first rather than to whichever document mongo happened to return
  fixedAt: Date,
  // whole items, every copy of each: nothing sells, lists or upgrades them until they are unfavorited
  favoriteItems: [{ type: mongoose.Schema.Types.ObjectId, ref: "Item" }],
  // rebuilt by the fandom sweep, never written by hand. rank 1 is what earns the badge.
  fanRank: {
    name: String,
    image: String,
    rarity: String,
    count: Number,
    rank: Number,
    fans: Number,
    // the runner-up's count and when this player pinned, so a profile can show the gap
    // and the standing without going back to the board
    second: Number,
    since: Date,
  },
  collectionRank: {
    distinct: Number,
    total: Number,
    rank: Number,
  },
  // which sweep last saw this account, so the next one can clear whoever it did not touch
  fanStamp: Date,
  // earned or granted badges. top fan is not here: it is derived from fanRank, because
  // it can be taken off a player the moment someone outcollects them.
  badges: [
    {
      _id: false,
      key: { type: String, required: true },
      awardedAt: { type: Date, default: Date.now },
      note: String,
      // the human name behind a keyed badge, so a collection one can be shown without
      // looking its category up again
      label: String,
    },
  ],
  // the one badge the player wears around the site. nothing shows until they pick one.
  selectedBadge: String,
  // which look the shared fan card uses. validated on read, because the poster styles
  // are only open while the player still leads a board.
  cardStyle: String,
  friends: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  friendRequests: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  xp: {
    type: Number,
    default: 0,
  },
  level: {
    type: Number,
    default: 0,
  },
  profilePicture: {
    type: String,
    default: "", // default "" to a default image URL
  },
  // whatever the account started with, a google picture or the placeholder, kept so an
  // item avatar can always be undone without guessing which one they came from
  basePicture: {
    type: String,
    default: "",
  },
  isAdmin: {
    type: Boolean,
    default: false,
  },
  // a disabled account keeps its rows so the ledger and every board stay consistent, but
  // nothing it holds can be used again. banning by deletion would tear holes in both.
  disabled: {
    type: Boolean,
    default: false,
  },
  disabledAt: Date,
  disabledReason: String,
  nextBonus: {
    type: Date,
    default: () => Date.now() - 86400000 // now - 24 hours
  },
  bonusAmount: {
    type: Number,
    default: 1000, // sets the initial bonus amount to 1000
  },
  // KP that only spends on the game it is keyed by; what it wins lands in the wallet
  gameCredits: {
    type: Object,
    default: {},
  },
  // when each game's credit stops paying, keyed the same way; every take that adds to one pushes it out
  gameCreditsExpireAt: {
    type: Object,
    default: {},
  },
  // which game the pot's tenth is riding on, and how much of a pot has been taken toward
  // the next one; see utils/pot.js
  potPickIndex: {
    type: Number,
    default: 0,
  },
  potCycleClaimed: {
    type: Number,
    default: 0,
  },
  // the "still there?" check on pot takes (utils/stillThere.js): the last answer, the last take, and when that run of takes began
  stillThereAt: Date,
  potLastTakeAt: Date,
  potRunStart: Date,
  // features a few accounts see before everyone does
  betaFlags: [String],
  // daisu's first-login tour: offered to accounts created after it shipped, then taken or skipped
  onboarding: {
    status: { type: String, enum: ["offered", "active", "skipped", "done"] },
    step: String,
    startedAt: Date,
    endedAt: Date,
  },
  // the one-off talks she gives for an event, by key (utils/xmas.js INTRO), once per account
  seenIntros: [String],
  // daisu's shop: the features an account in her beta has opened, each bought or kept from its history
  unlocks: [{ _id: false, key: String, via: String, at: Date }],
  // the xp multipliers the unlocks add up to: `all` for every bet, a game key for its charm. rewritten on purchase
  xpBoost: { type: mongoose.Schema.Types.Mixed, default: {} },
  // when that history was read; it is read once, so a feature never comes or goes on its own afterwards
  unlocksCheckedAt: Date,
  weeklyWinnings: {
    type: Number,
    default: 0,
  },
  lastWinningsUpdate: {
    type: Date,
    default: Date.now,
  },
  // affiliate identity: the vanity code others register with, set once
  referralCode: {
    type: String,
  },
  referredBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
  },
  // commission already paid out, so available = earned - claimed stays ledger-derived
  referralClaimed: {
    type: Number,
    default: 0,
  },
  // the level-10 reward went to this user's referrer; set once, never unset
  referralMilestonePaid: {
    type: Boolean,
    default: false,
  },

  // marketing consent is opt-in and defaults to off: nobody who signed up before it
  // existed is treated as having agreed. service mail does not consult it.
  marketingOptIn: {
    type: Boolean,
    default: false,
  },
  marketingOptInAt: Date,
  // secret in the one-click unsubscribe link, so it works without a login
  unsubscribeToken: {
    type: String,
    default: () => uuid.v4(),
  },
  // set by the SES bounce/complaint feed; nothing is ever sent to a suppressed address
  emailSuppressed: {
    type: Boolean,
    default: false,
  },
  emailSuppressedReason: String,
  emailSuppressedAt: Date,
  // set when the player clicks the link we mailed. google sign-in and a linked discord count as verified too (utils/verification.js)
  emailVerifiedAt: Date,
  // the inbox that verification was proved on, gmail dots and +tags folded, so one inbox verifies one account
  verifiedMailbox: String,
  // a referrer's signup bonus waits here until the account they brought is verified
  referralBonusPending: Boolean,
  // staff's decision on a referee seen on their referrer's connection: approved pays as usual, rejected never pays
  referralReview: { type: String, enum: ["approved", "rejected"] },
  referralReviewedAt: Date,
  referralReviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  // verification emails sent today, so the button cannot be used to flood an inbox
  verifyMail: {
    day: String,
    sent: Number,
    lastAt: Date,
  },
  // set by staff: the account still plays but cannot trade, chat, join the rain, earn referrals or rank until
  // lifted, which removes the field (utils/limits.js). the reason is shown to the player
  limited: {
    at: Date,
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    reason: String,
  },

  // the linked discord account. set only by the bot's link flow, which needs a logged-in
  // session on the site, so a discord id can never claim an account on its own.
  discordId: String,
  discordName: String,
  discordLinkedAt: Date,
  // the servers this player has actually used the bot in, which is what a per-server board
  // counts. it holds who plays, not who is a member, so no privileged intent is needed.
  discordGuilds: [String],
  // whether they are in the home server right now, which is what the gift's discord boost
  // is paid on. written only by the bot, off the member events, so nothing on the money
  // path ever has to call discord to find out.
  discordInGuild: Boolean,
  discordGuildSyncedAt: Date,

  // the daily gift. one spin per site-day; the streak tilts the odds toward the rarer
  // slots and resets the moment a day is missed.
  giftNextAt: Date,
  giftLastAt: Date,
  giftStreak: {
    type: Number,
    default: 0,
  },
  // free openings of one specific case. the grant is per case, never per category, so a
  // cheap win cannot be spent on the dearest thing in the same theme.
  freeOpens: [
    {
      grantId: { type: String, default: () => uuid.v4() },
      caseId: { type: mongoose.Schema.Types.ObjectId, ref: "Case", required: true },
      remaining: { type: Number, required: true, min: 0 },
      wonAt: { type: Date, default: Date.now },
      expiresAt: { type: Date, required: true },
    },
  ],

});

UserSchema.index({ slug: 1 }, { unique: true, sparse: true }); // profile url lookup
UserSchema.index({ pastNames: 1 }, { sparse: true }); // a freed name stays refused
UserSchema.index({ pastSlugs: 1 }, { sparse: true }); // links shared before a rename
UserSchema.index({ referralCode: 1 }, { unique: true, sparse: true });
UserSchema.index({ referredBy: 1 }, { sparse: true });
UserSchema.index({ weeklyWinnings: -1 }); // leaderboard, ranking window, weekly cron
UserSchema.index({ level: -1 }); // the idle seats the daily board fills its empty rows with
UserSchema.index({ "fixedItem.name": 1 }, { sparse: true }); // fan board recount on pin
UserSchema.index({ discordId: 1 }, { unique: true, sparse: true }); // bot lookups, one account per discord user
UserSchema.index({ discordGuilds: 1 }, { sparse: true }); // per-server boards
UserSchema.index({ verifiedMailbox: 1 }, { unique: true, sparse: true }); // one verified account per inbox
UserSchema.index({ "limited.at": 1 }, { sparse: true }); // the staff list and the leaderboard's exclusions

module.exports = User = mongoose.model("User", UserSchema);
