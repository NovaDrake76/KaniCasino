const xmas = require("../../utils/xmas");

const START = "2026-12-12T03:00:00.000Z";
const day = (n, plusMs = 0) => new Date(Date.parse(START) + n * xmas.DAY_MS + plusMs);

describe("the christmas event", () => {
  afterEach(() => {
    process.env.XMAS_START = "";
  });

  describe("while it runs", () => {
    beforeEach(() => {
      process.env.XMAS_START = START;
    });

    it("adds a quarter in the first week, a half in the second and doubles the pot in the third", () => {
      expect(xmas.bonusRate(day(0))).toBe(0.25);
      expect(xmas.bonusRate(day(6, xmas.DAY_MS - 1))).toBe(0.25);
      expect(xmas.bonusRate(day(7))).toBe(0.5);
      expect(xmas.bonusRate(day(13, xmas.DAY_MS - 1))).toBe(0.5);
      expect(xmas.bonusRate(day(14))).toBe(1);
      expect(xmas.bonusRate(day(20, xmas.DAY_MS - 1))).toBe(1);
    });

    it("is not on before it starts or from day 21", () => {
      expect(xmas.bonusRate(day(0, -1))).toBe(0);
      expect(xmas.bonusRate(day(21))).toBe(0);
      expect(xmas.bonusRate(day(40))).toBe(0);
      expect(xmas.dayOf(day(21))).toBeNull();
    });

    it("counts whole days from the start", () => {
      expect(xmas.dayOf(day(0))).toBe(0);
      expect(xmas.dayOf(day(8, 3600000))).toBe(8);
      expect(xmas.dayOf(day(20, xmas.DAY_MS - 1))).toBe(20);
    });

    it("multiplies the pot by one plus the rate, rounded down to a whole coin", () => {
      expect(xmas.multiplier(day(1))).toBe(1.25);
      expect(xmas.multiplier(day(9))).toBe(1.5);
      expect(xmas.multiplier(day(15))).toBe(2);
      expect(xmas.potSize(1000, day(1))).toBe(1250);
      expect(xmas.potSize(281, day(1))).toBe(351);
      expect(xmas.potSize(281, day(9))).toBe(421);
      expect(xmas.potSize(281, day(15))).toBe(562);
      expect(xmas.potSize(281, day(30))).toBe(281);
    });

    it("tells the pot's status which event runs, at what rate and until when", () => {
      expect(xmas.eventOf(day(8))).toEqual({
        key: "xmas",
        rate: 0.5,
        endsAt: "2027-01-02T03:00:00.000Z",
        tiers: [
          { rate: 0.25, from: "2026-12-12T03:00:00.000Z" },
          { rate: 0.5, from: "2026-12-19T03:00:00.000Z" },
          { rate: 1, from: "2026-12-26T03:00:00.000Z" },
        ],
      });
      expect(xmas.eventOf(day(21))).toBeNull();
    });

    it("is on for the shop from the first moment of day 0 to the last of day 20", () => {
      expect(xmas.isOn(day(0, -1))).toBe(false);
      expect(xmas.isOn(day(0))).toBe(true);
      expect(xmas.isOn(day(20, xmas.DAY_MS - 1))).toBe(true);
      expect(xmas.isOn(day(21))).toBe(false);
    });

    it("has her intro due from level 15 for an account that has not seen it", () => {
      expect(xmas.introDue({ level: 15 }, day(3))).toBe(true);
      expect(xmas.introDue({ level: 14 }, day(3))).toBe(false);
      expect(xmas.introDue({ level: 40, seenIntros: ["xmas2026"] }, day(3))).toBe(false);
      expect(xmas.introDue({ level: 40 }, day(21))).toBe(false);
    });

    it("has a tier for each week of the three", () => {
      expect(xmas.DAYS).toBe(21);
      expect(xmas.TIERS.map((t) => [t.fromDay, t.rate])).toEqual([
        [0, 0.25],
        [7, 0.5],
        [14, 1],
      ]);
    });
  });

  it("is off when the start is not set", () => {
    delete process.env.XMAS_START;
    expect(xmas.startAt()).toBeNull();
    expect(xmas.bonusRate(day(3))).toBe(0);
    expect(xmas.multiplier(day(3))).toBe(1);
    expect(xmas.potSize(1000, day(3))).toBe(1000);
    expect(xmas.eventOf(day(3))).toBeNull();
  });

  it("is off when the start cannot be read", () => {
    process.env.XMAS_START = "next tuesday";
    expect(xmas.startAt()).toBeNull();
    expect(xmas.bonusRate(day(3))).toBe(0);
  });

  it("reads the start at every call, so it can move while the server runs", () => {
    process.env.XMAS_START = START;
    expect(xmas.bonusRate(day(3))).toBe(0.25);
    process.env.XMAS_START = day(-12).toISOString();
    expect(xmas.bonusRate(day(3))).toBe(1);
  });

  describe("with an end of its own", () => {
    afterEach(() => {
      process.env.XMAS_END = "";
    });

    it("runs its last week to XMAS_END instead of day 21", () => {
      process.env.XMAS_START = "2026-12-10T03:00:00Z";
      process.env.XMAS_END = "2027-01-01T03:00:00Z";
      expect(xmas.bonusRate(new Date("2026-12-31T20:00:00Z"))).toBe(1);
      expect(xmas.eventOf(new Date("2026-12-31T20:00:00Z")).endsAt).toBe("2027-01-01T03:00:00.000Z");
      expect(xmas.isOn(new Date("2027-01-01T03:00:00Z"))).toBe(false);
      process.env.XMAS_START = "";
    });
  });
});
