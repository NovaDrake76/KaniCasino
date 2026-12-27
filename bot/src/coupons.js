const api = require("./api");
const { perksOf, LOOK_MS } = require("./boosts");
const { couponMessage } = require("./embeds");

// the channel the daily coupon is posted in. unset, the bot drops nothing
const CHANNEL_ID = process.env.COUPON_CHANNEL_ID || "";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// a failed drop (the site restarting, say) is tried again this much later, a few times at most
const RETRY_MS = 15 * MINUTE;
const RETRIES = 3;

// the utc hours a drop may land in; the default is the afternoon in brazil and the day in the us
const windowOf = (raw = process.env.COUPON_HOURS_UTC || "12-23") => {
  const [from, to] = String(raw).split("-").map(Number);
  return Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to <= 24 && from < to ? { from, to } : { from: 12, to: 23 };
};

// the window split into as many parts as the day has drops, each [from, to), for the day of `at`
function partsOf(at, hours = windowOf(), perDay = 1) {
  const base = Math.floor(at / DAY) * DAY + hours.from * HOUR;
  const size = ((hours.to - hours.from) * HOUR) / perDay;
  return Array.from({ length: perDay }, (_, i) => [base + Math.round(i * size), base + Math.round((i + 1) * size)]);
}

// a random moment in the first part with room left after `after`, today's or the next day's
function nextDropAt(after, random = Math.random, hours = windowOf(), perDay = 1) {
  for (const start of [after, after + DAY]) {
    for (const [lo, to] of partsOf(start, hours, perDay)) {
      const from = Math.max(lo, after);
      if (from < to) return from + Math.floor(random() * (to - from));
    }
  }
  return partsOf(after + DAY, hours, perDay)[0][0];
}

// where the part holding `now` ends, so the next drop goes in the part after it; outside every part, now
function partEnd(now, hours = windowOf(), perDay = 1) {
  const part = partsOf(now, hours, perDay).find(([from, to]) => now >= from && now < to);
  return part ? part[1] : now;
}

// one look at the boosts and the clock, handing back the plan to hold until the next one. the site caps the drops a day,
// so a plan rolled a second time today only hears "already out"
async function look(channel, plan, { now = Date.now(), random = Math.random } = {}) {
  const hours = windowOf();
  const { boosts } = await perksOf(channel.guild);
  const { perDay } = await api.couponTerms(boosts);
  const planFrom = (after) => ({ perDay, at: perDay ? nextDropAt(after, random, hours, perDay) : Infinity, tries: 0 });
  // no plan yet, boosts that changed how many drops a day has, or a drop missed by more than an hour
  if (!plan || plan.perDay !== perDay || now - plan.at > HOUR) return planFrom(now + MINUTE);
  if (now < plan.at) return plan;
  try {
    const coupon = await api.dropCoupon(boosts);
    await channel.send(couponMessage(coupon));
    console.log(`bot: dropped coupon ${coupon.code}`);
  } catch (err) {
    if (err.status !== 409 && plan.tries < RETRIES) {
      console.error("bot coupon drop:", err.message);
      return { ...plan, at: now + RETRY_MS, tries: plan.tries + 1 };
    }
    if (err.status !== 409) console.error("bot coupon drop gave up:", err.message);
  }
  return planFrom(partEnd(now, hours, perDay));
}

function start(client) {
  if (!CHANNEL_ID) return null;
  let timer = null;
  let plan = null;
  const run = async () => {
    let wait = RETRY_MS;
    try {
      // the channel first: a drop nobody can see would still use up the day
      const next = await look(await client.channels.fetch(CHANNEL_ID), plan);
      if (next !== plan) console.log(next.perDay ? `bot: next coupon drop at ${new Date(next.at).toISOString()}` : "bot: no boosts, no coupon drops");
      plan = next;
      wait = Math.min(LOOK_MS, Math.max(1000, plan.at - Date.now()));
    } catch (err) {
      console.error("bot coupon look:", err.message);
    }
    timer = setTimeout(run, wait);
  };
  run();
  return () => clearTimeout(timer);
}

module.exports = { CHANNEL_ID, windowOf, partsOf, nextDropAt, partEnd, look, start };
