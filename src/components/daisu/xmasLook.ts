import { useContext, useSyncExternalStore } from "react";
import UserContext from "../../UserContext";
import { PLAIN_FLATS, XMAS_FLATS } from "./daisuArtFiles";
import { isXmas } from "./xmas";

// the key the server names in /users/me while the intro is due (backend utils/xmas.js INTRO)
export const XMAS_INTRO = "xmas2026";

// closed in this tab: the app remounts on a language change, and the intro must not come back while the server's mark is in flight
const closed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const introClosed = (id: string) => closed.has(`${id}:${XMAS_INTRO}`);

export const closeIntro = (id: string) => {
  closed.add(`${id}:${XMAS_INTRO}`);
  version += 1;
  listeners.forEach((fn) => fn());
};

// the player is still owed her intro, so nothing on the page may give the hat away before she does
export const useIntroPending = () => {
  // outside the app's provider (a test, a storybook frame) nobody is owed anything
  const userData = useContext(UserContext)?.userData;
  useSyncExternalStore(subscribe, () => version);
  const id: string | null = userData?.id ?? null;
  return !!id && !!userData?.features?.daisu && userData?.intro === XMAS_INTRO && !introClosed(id);
};

export const useFestive = () => {
  const pending = useIntroPending();
  return isXmas() && !pending;
};

export const useFlats = () => (useFestive() ? XMAS_FLATS : PLAIN_FLATS);
