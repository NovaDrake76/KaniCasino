import type { useXmasIntro } from "./XmasIntro.services";
import type { Expression } from "../daisuFace";

export interface IntroStep {
  line: string;
  reply: string;
  // from the "Jolly Daisu." line on she is the festive one
  jolly: boolean;
  expression: Expression;
}

// what has to be true for her intro to open, all of it known before it does
export interface IntroGate {
  due: boolean;
  userFlowOpen: boolean;
  tourStatus: string | null;
  tourRan: boolean;
  helping: boolean;
  pathname: string;
}

export type XmasIntroViewProps = ReturnType<typeof useXmasIntro>;
