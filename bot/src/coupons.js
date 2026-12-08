const api = require("./api");
const { couponMessage } = require("./embeds");

// the channel the daily coupon is posted in. unset, the bot drops nothing
const CHANNEL_ID = process.env.COUPON_CHANNEL_ID || "";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// a failed drop (the site restarting, say) is tried again this much later, a few times at most
const RETRY_MS = 15 * 60 * 1000;
const RETRIES = 3;

// the utc hours a drop may land in; the default is the afternoon in brazil and the day in the us
const windowOf = (raw = process.env.COUPON_HOURS_UTC || "12-23") => {
  const [from, to] = String(raw).split("-").map(Number);
  return Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to <= 24 && from < to ? { from, to } : { from: 12, to: 23 };
};

// how many drops the window is split into, one at a random moment in each part; the site caps the day the same way
const perDayOf = (raw = process.env.COUPON_DROPS_PER_DAY) => {
  const n = Number(raw || 1);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : 1;
};

// the window's parts for the day of `at`, each [from, to)
function partsOf(at, hours = windowOf(), perDay = perDayOf()) {
  const base = Math.floor(at / DAY) * DAY + hours.from * HOUR;
  const size = ((hours.to - hours.from) * HOUR) / perDay;
  return Array.from({ length: perDay }, (_, i) => [base + Math.round(i * size), base + Math.round((i + 1) * size)]);
}

// a random moment in the first part with room left after `after`, today's or the next day's
function nextDropAt(after, random = Math.random, hours = windowOf(), perDay = perDayOf()) {
  for (const start of [after, after + DAY]) {
    for (const [lo, to] of partsOf(start, hours, perDay)) {
      const from = Math.max(lo, after);
      if (from < to) return from + Math.floor(random() * (to - from));
    }
  }
  return partsOf(after + DAY, hours, perDay)[0][0];
}

// where the part holding `now` ends, so the next drop goes in the part after it; outside every part, now
function partEnd(now, hours = windowOf(), perDay = perDayOf()) {
  const part = partsOf(now, hours, perDay).find(([from, to]) => now >= from && now < to);
  return part ? part[1] : now;
}

// the site caps the drops a day, so a restart that rolls a second time today only hears "already out"
function start(client) {
  if (!CHANNEL_ID) return null;
  let timer = null;
  const plan = (at, tries = 0) => {
    clearTimeout(timer);
    timer = setTimeout(() => run(tries), Math.max(0, at - Date.now()));
    console.log(`bot: next coupon drop at ${new Date(at).toISOString()}`);
  };
  const run = async (tries) => {
    try {
      // the channel first: a drop nobody can see would still use up the day
      const channel = await client.channels.fetch(CHANNEL_ID);
      const coupon = await api.dropCoupon();
      await channel.send(couponMessage(coupon));
      console.log(`bot: dropped coupon ${coupon.code}`);
    } catch (err) {
      if (err.status !== 409 && tries < RETRIES) {
        console.error("bot coupon drop:", err.message);
        return plan(Date.now() + RETRY_MS, tries + 1);
      }
      if (err.status !== 409) console.error("bot coupon drop gave up:", err.message);
    }
    plan(nextDropAt(partEnd(Date.now())));
  };
  plan(nextDropAt(Date.now() + 60 * 1000));
  return () => clearTimeout(timer);
}

module.exports = { CHANNEL_ID, windowOf, perDayOf, partsOf, nextDropAt, partEnd, start };
