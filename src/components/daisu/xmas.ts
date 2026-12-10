// the christmas look goes up with the deploy and comes down by itself here, with no second deploy
export const XMAS_END = new Date("2027-01-01T03:00:00Z");

export const isXmas = (now: Date = new Date()) => now.getTime() < XMAS_END.getTime();
