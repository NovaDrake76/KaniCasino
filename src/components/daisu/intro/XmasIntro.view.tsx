import { createPortal } from "react-dom";
import { FiX } from "react-icons/fi";
import TypedText from "../TypedText";
import { Backdrop } from "../tour/tourParts";
import IntroFigure from "./IntroFigure";
import type { XmasIntroViewProps } from "./XmasIntro.types";

// every step's words are laid out in one cell and only the current one is seen, so the card keeps its size from the first step to the last
const Stack = ({ items, current, typed = false, center = false }: { items: string[]; current: number; typed?: boolean; center?: boolean }) => (
  <span className={center ? "grid items-center" : "grid"}>
    {items.map((text, i) =>
      i === current ? (
        <span key={i} className="col-start-1 row-start-1">
          {typed ? <TypedText text={text} /> : text}
        </span>
      ) : (
        <span key={i} aria-hidden className="invisible col-start-1 row-start-1">
          {text}
        </span>
      )
    )}
  </span>
);

const XmasIntroView: React.FC<XmasIntroViewProps> = ({ show, index, lines, replies, speakers, speakerIndex, expression, jolly, locked, closeLabel, onReply, onClose }) => {
  if (!show) return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[150] text-white">
      <Backdrop>
        <div role="dialog" aria-modal="true" aria-label={speakers[speakerIndex]} className="relative flex max-h-full w-full overflow-y-auto bg-surface shadow-2xl md:w-[640px]">
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="absolute right-2 top-2 rounded-none border-none bg-transparent p-2 text-ink-faint hover:border-none hover:text-ink-soft focus:outline-none focus-visible:text-ink-soft"
          >
            <FiX />
          </button>
          <div className="hidden h-[310px] w-[220px] shrink-0 items-end justify-center bg-surface-nav px-2.5 md:flex">
            <IntroFigure expression={expression} jolly={jolly} className="h-[258px]" />
          </div>
          <div className="flex min-w-0 flex-1 items-start gap-3.5 px-4 pb-5 pt-5 md:px-8 md:pb-7 md:pt-8">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden md:hidden">
              <IntroFigure expression={expression} jolly={jolly} className="absolute left-[-18%] top-[17%] w-[136%]" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3 md:gap-4">
              <span className="pr-8 text-[11px] font-bold uppercase tracking-wider text-accent-gold">
                <Stack items={speakers} current={speakerIndex} />
              </span>
              <p className="m-0 text-[15px] leading-relaxed text-ink md:text-base">
                <Stack items={lines} current={index} typed />
              </p>
              <button
                type="button"
                onClick={onReply}
                disabled={locked}
                className="min-h-[48px] disabled:cursor-default disabled:opacity-60 rounded-md border-none bg-accent px-5 py-2.5 text-[15px] font-bold leading-snug text-white hover:border-none hover:bg-accent-light focus:outline-none focus-visible:bg-accent-light md:mt-1 md:min-h-[40px] md:self-start md:py-2 md:text-sm"
              >
                <Stack items={replies} current={index} center />
              </button>
            </div>
          </div>
        </div>
      </Backdrop>
    </div>,
    document.body
  );
};

export default XmasIntroView;
