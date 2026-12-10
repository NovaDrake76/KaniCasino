// the christmas event: for three weeks from XMAS_START the pot pays more, a step up each week; unset or unreadable, it is off
const KEY = "xmas";
const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS = 21;
// what the event adds to a full pot, from each day of it on
const TIERS = [
  { fromDay: 0, rate: 0.25 },
  { fromDay: 7, rate: 0.5 },
  { fromDay: 14, rate: 1 },
];

// read at call time, so the dev server can move the event while it runs
const startAt = () => {
  const at = Date.parse(process.env.XMAS_START || "");
  return Number.isFinite(at) ? new Date(at) : null;
};

// three weeks unless XMAS_END names another moment, which lets the last week run to the turn of the year
const endAt = () => {
  const start = startAt();
  if (!start) return null;
  const at = Date.parse(process.env.XMAS_END || "");
  return Number.isFinite(at) && at > start.getTime() ? new Date(at) : new Date(start.getTime() + DAYS * DAY_MS);
};

// whole days since the start, or null outside the event
const dayOf = (now = new Date()) => {
  const start = startAt();
  if (!start) return null;
  const day = Math.floor((now.getTime() - start.getTime()) / DAY_MS);
  return day >= 0 && now.getTime() < endAt().getTime() ? day : null;
};

const bonusRate = (now = new Date()) => {
  const day = dayOf(now);
  if (day === null) return 0;
  return TIERS.filter((t) => day >= t.fromDay).pop().rate;
};

// the shop sells its decorations only while this is true
const isOn = (now = new Date()) => dayOf(now) !== null;

const multiplier = (now = new Date()) => 1 + bonusRate(now);

// the full pot a take is priced on right now; the stored size never changes, so the event ends with no migration
const potSize = (bonusAmount, now = new Date()) => Math.floor(bonusAmount * multiplier(now));

// what the pot's status says about the event, or null while it is off
const eventOf = (now = new Date()) => {
  const rate = bonusRate(now);
  if (!(rate > 0)) return null;
  const start = startAt().getTime();
  // each step with the moment it begins, so the card can draw where the event stands
  const tiers = TIERS.map((t) => ({ rate: t.rate, from: new Date(start + t.fromDay * DAY_MS).toISOString() }));
  return { key: KEY, rate, endsAt: endAt().toISOString(), tiers };
};

// her talk about the event, shown once per account (User.seenIntros) to players far enough along to know her
const INTRO = "xmas2026";
const INTRO_LEVEL = 15;
const introDue = (user, now = new Date()) =>
  !!user && isOn(now) && (user.level || 0) >= INTRO_LEVEL && !(user.seenIntros || []).includes(INTRO);

module.exports = { KEY, DAY_MS, DAYS, TIERS, INTRO, INTRO_LEVEL, startAt, endAt, dayOf, isOn, bonusRate, multiplier, potSize, eventOf, introDue };
