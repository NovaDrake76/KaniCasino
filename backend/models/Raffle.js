const mongoose = require("mongoose");

// daisu's daily raffle on discord. who entered lives on the raffle: the home server is small, and one write both checks and records an entry
const RaffleSchema = new mongoose.Schema(
  {
    // the utc day it closes, unique, so two openings racing for the same day cannot both land
    day: { type: String, required: true, unique: true },
    amount: { type: Number, required: true, min: 1 },
    closesAt: { type: Date, required: true },
    entrants: { type: [String], default: [] }, // discord ids
    settledAt: { type: Date, default: null },
    // null once settled means nobody could win it
    winner: {
      type: new mongoose.Schema({ userId: mongoose.Schema.Types.ObjectId, discordId: String, username: String }, { _id: false }),
      default: null,
    },
    // the posts already made for it, so a bot restart neither repeats nor skips one
    messageId: { type: String, default: null },
    announcedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

RaffleSchema.index({ closesAt: -1 });

module.exports = mongoose.model("Raffle", RaffleSchema);
