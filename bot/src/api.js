const BASE = (process.env.API_BASE_URL || "http://127.0.0.1:5001").replace(/\/$/, "");

// every call carries both keys: the site key, because the whole api sits behind it, and
// the bot secret, because the site key ships in the frontend bundle and guards nothing.
const headers = () => ({
  "Content-Type": "application/json",
  "x-api-key": process.env.API_KEY || "",
  "x-bot-secret": process.env.DISCORD_BOT_SECRET || "",
});

// the backend is on the same box, so a slow call means it is in trouble rather than far away
const TIMEOUT_MS = 8000;

class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    // the whole body, so a caller can branch on a flag rather than on the wording
    this.data = data || {};
  }
}

async function call(method, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) throw new ApiError(res.status, data.message || "Request failed", data);
    return data;
  } catch (err) {
    if (err.name === "AbortError") throw new ApiError(504, "The site did not answer in time");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const get = (path) => call("GET", path);
const post = (path, body) => call("POST", path, body);

module.exports = {
  ApiError,
  linkStart: (discordId, discordName) => post("/discord/link/start", { discordId, discordName }),
  showcase: (discordId) => get(`/discord/showcase/${encodeURIComponent(discordId)}`),
  topFan: (name, guildId) =>
    get(`/discord/topfan/${encodeURIComponent(name)}?guild=${encodeURIComponent(guildId)}`),
  leaderboard: (guildId, sort) =>
    get(`/discord/leaderboard?guild=${encodeURIComponent(guildId)}&sort=${encodeURIComponent(sort)}`),
  // fired and forgotten: being on a server board is not worth failing a command over
  seen: (discordId, guildId) =>
    post("/discord/seen", { discordId, guildId }).catch(() => {}),

  // one write per join or leave, so the site never has to ask discord who is a member
  membership: (discordId, guildId, present) =>
    post("/discord/membership", { discordId, guildId, present }),
  // the whole member list at boot, which heals anything missed while the bot was down
  syncMembers: (guildId, members) => post("/discord/membership", { guildId, members }),

  categories: () => get("/discord/categories"),

  // `category` switches the backend to a stable page of one shelf; without it this is the
  // autocomplete list, which is ordered per player and must not be paged
  cases: (query, discordId, page) => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (discordId) params.set("discordId", discordId);
    if (page && page.category) params.set("category", page.category);
    if (page && page.offset) params.set("offset", String(page.offset));
    const suffix = params.toString();
    return get("/discord/cases" + (suffix ? `?${suffix}` : ""));
  },
  preview: (caseId) => get(`/discord/preview/${encodeURIComponent(caseId)}`),
  // the interaction id is what stops one command charging twice if the gateway replays it
  openCase: (discordId, interactionId, caseId, quantity) =>
    post("/discord/open", { discordId, interactionId, caseId, quantity }),
  // the site sets the amount, the cap and the clock from the boosts; the bot only counts them and says when
  couponTerms: (boosts) => get(`/discord/coupons?boosts=${boosts}`),
  dropCoupon: (boosts) => post("/discord/coupons", { boosts }),
  // the daily raffle: the bot posts it and reads the tags, the site keeps the entries, picks and pays
  raffle: () => get("/discord/raffle"),
  raffleOpen: () => post("/discord/raffle/open"),
  raffleCancel: (raffleId) => post("/discord/raffle/cancel", { raffleId }),
  raffleEnter: (raffleId, discordId) => post("/discord/raffle/enter", { raffleId, discordId }),
  raffleDraw: (raffleId, tagged) => post("/discord/raffle/draw", { raffleId, tagged }),
  rafflePosted: (raffleId, messageId) => post("/discord/raffle/posted", { raffleId, messageId }),
  // the public lottery page, read only: the last settled draw and the next one
  lottery: () => get("/lottery"),
};
