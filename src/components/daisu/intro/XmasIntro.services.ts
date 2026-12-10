import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import UserContext from "../../../UserContext";
import { markIntroSeen } from "../../../services/daisu/DaisuService";
import { useTour } from "../tour/tourStore";
import { useHelp } from "../tour/helpStore";
import { artFiles } from "../daisuArtFiles";
import type { Expression } from "../daisuFace";
import { XMAS_INTRO, closeIntro, useIntroPending } from "../xmasLook";
import i18n from "../../../i18n";
import type { IntroGate, IntroStep } from "./XmasIntro.types";

export { XMAS_INTRO };
const STEPS = 11;
// the "Jolly Daisu." line: from here on she wears the hat
const JOLLY_FROM = 7;
// the face she wears on each line
const FACES: Expression[] = ["default", "default", "default", "sharp", "default", "smug", "default", "smug", "smug", "sharp", "default"];
// a reply cannot be pressed again this soon, so a double click does not skip a line
const REPLY_LOCK_MS = 1000;


// it waits for every dialog that opens by itself on a visit: the login, her tour's welcome or a tour under way, a mission's walkthrough.
// a tour run in this tab ends on her room or in a game, so then the intro keeps for the next visit
export const introCanOpen = (g: IntroGate) =>
  g.due && !g.userFlowOpen && g.tourStatus !== "offered" && g.tourStatus !== "active" && !g.tourRan && !g.helping && !g.pathname.startsWith("/link/");

export const introSteps = (): IntroStep[] =>
  Array.from({ length: STEPS }, (_, i) => ({
    line: i18n.t(`daisu.xmasIntro.steps.${i}.line`),
    reply: i18n.t(`daisu.xmasIntro.steps.${i}.reply`),
    jolly: i >= JOLLY_FROM,
    expression: FACES[i],
  }));

export const useXmasIntro = () => {
  const { userData, openUserFlow } = useContext(UserContext);
  const id: string | null = userData?.id ?? null;
  const tour = useTour();
  const help = useHelp();
  const { pathname } = useLocation();
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const [ranFor, setRanFor] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const unlock = useRef<ReturnType<typeof setTimeout>>();
  const steps = useMemo(introSteps, []);

  const due = useIntroPending();
  // the server's word until the tour store has taken it for this account; from then on the store is ahead of it
  const tourStatus = tour.owner === id ? tour.status : userData?.onboarding?.status ?? null;
  const canOpen = introCanOpen({ due, userFlowOpen: !!openUserFlow, tourStatus, tourRan: !!id && ranFor === id, helping: !!help.goal, pathname });

  useEffect(() => {
    if (id && tour.owner === id && tour.status === "active") setRanFor(id);
  }, [id, tour.owner, tour.status]);

  // once open it stays until the player closes it, so nothing that starts behind it can take it away mid-sentence
  useEffect(() => {
    if (canOpen) setOpen(true);
  }, [canOpen]);

  useEffect(() => {
    if (due) return;
    setOpen(false);
    setIndex(0);
  }, [due]);

  // the hat comes on at step eight; asked for up front, so the switch never waits on the network
  useEffect(() => {
    if (!open || typeof Image === "undefined") return;
    artFiles().forEach((src) => {
      new Image().src = src;
    });
  }, [open]);

  useEffect(() => () => clearTimeout(unlock.current), []);

  const close = () => {
    if (id) closeIntro(id);
    setOpen(false);
    markIntroSeen(XMAS_INTRO).catch(() => undefined);
  };

  const step = steps[index];
  const reply = () => {
    if (locked) return;
    if (index + 1 >= steps.length) return close();
    setIndex(index + 1);
    setLocked(true);
    unlock.current = setTimeout(() => setLocked(false), REPLY_LOCK_MS);
  };
  const speakers = ["Daisu", i18n.t("daisu.xmasIntro.jolly")];

  return {
    show: open && due,
    index,
    lines: steps.map((s) => s.line),
    replies: steps.map((s) => s.reply),
    speakers,
    speakerIndex: step.jolly ? 1 : 0,
    expression: step.expression,
    jolly: step.jolly,
    locked,
    closeLabel: i18n.t("daisu.close"),
    onReply: reply,
    onClose: close,
  };
};
