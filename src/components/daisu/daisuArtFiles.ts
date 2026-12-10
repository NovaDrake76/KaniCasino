import { ART_VERSION } from "./daisuParts";
import { XMAS_VERSION } from "./xmasParts";
import { isXmas } from "./xmas";

// the drawings her card stacks, and their paths, in one place so the card and the preload agree
export const PART = (name: string) => `/images/daisu/parts/${name}.webp?v=${ART_VERSION}`;
// the hat, the ribbon on her jar and the festive flat drawings, made by tools/daisu/xmas.py
export const XMAS = (name: string) => `/images/daisu/xmas/${name}.webp?v=${XMAS_VERSION}`;

// her head and her whole flat drawing, plain and festive, for a place that shows one or the other on purpose (her christmas intro)
export const PLAIN_FLATS = { bust: `/images/daisu/bust.webp?v=${ART_VERSION}`, idle: `/images/daisu/idle.webp?v=${ART_VERSION}` };
export const XMAS_FLATS = { bust: XMAS("bust"), idle: XMAS("idle") };

// the ones the places that show her without stacking the parts use today
export const flatFiles = (now: Date = new Date()) => (isXmas(now) ? XMAS_FLATS : PLAIN_FLATS);

// read once at load: a tab left open past the end of the event keeps the festive ones until it reloads
const flat = flatFiles();
export const BUST = flat.bust;
export const IDLE = flat.idle;

export const PARTS = [
  "base",
  "jar-0", "jar-1", "jar-2", "jar-3", "jar-4",
  "eyes-normal", "eyes-smug",
  "brows-neutral", "brows-smug", "brows-angry",
  "mouth-closed", "mouth-open", "mouth-smug",
];

export const XMAS_PARTS = ["hat", "ribbon"];

// what the card will stack today
export const artFiles = (now: Date = new Date()) => [...PARTS.map(PART), ...(isXmas(now) ? XMAS_PARTS.map(XMAS) : [])];

let warmed = false;

// her card used to fetch its layers the moment it opened, so the first open always waited on the
// network. they are asked for once the page is idle instead, so she is in the cache before the click
export const preloadDaisuArt = () => {
  if (warmed || typeof window === "undefined") return;
  warmed = true;
  const run = () => artFiles().forEach((src) => { new Image().src = src; });
  const w = window as Window & { requestIdleCallback?: (cb: () => void) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(run);
  else w.setTimeout(run, 1000);
};
