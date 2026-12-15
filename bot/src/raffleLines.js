// what daisu says to the raffle's winner
const WINNER_LINES = [
  "Congratulations. Don't spend it all in one spin. You will, though.",
  "The RNG picked you. I had nothing to do with it.",
  "You won. Act surprised.",
  "Luck looks good on you. Enjoy it while it lasts.",
  "It's yours. The rest of you may clap.",
];

const winnerLine = (random = Math.random) => WINNER_LINES[Math.floor(random() * WINNER_LINES.length)];

module.exports = { WINNER_LINES, winnerLine };
