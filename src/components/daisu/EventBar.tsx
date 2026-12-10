import { motion, useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";
import type { EventLine } from "./eventSteps";

const GLOW = ["0 0 0 0 rgba(255, 204, 0, 0.55)", "0 0 0 7px rgba(255, 204, 0, 0)"];
const FILL_S = 1.2;

// the event's milestones under the jar: the gold runs to today, the milestone in force keeps pulsing
const EventBar = ({ line }: { line: EventLine }) => {
  const { t } = useTranslation();
  const still = useReducedMotion();
  const width = `${line.progress * 100}%`;
  return (
    <div className="group/jolly relative w-full" data-testid="event-bar">
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 z-raised hidden w-max max-w-full -translate-x-1/2 bg-surface-nav px-3.5 py-2.5 text-center text-xs font-bold text-ink shadow-2xl group-hover/jolly:block"
      >
        {t("daisu.jollinessTip", { percent: line.percent })}
      </span>
      <span className="text-xs font-bold text-ink-muted">{t("daisu.jolliness")}</span>
      <div className="px-4 pt-3">
        <div className="relative h-1.5 w-full bg-surface-nav">
          <motion.div
            className="h-full bg-accent-gold"
            initial={{ width: still ? width : 0 }}
            animate={{ width }}
            transition={{ duration: still ? 0 : FILL_S, ease: "easeOut" }}
          />
          {line.steps.map((s) => (
            <div key={s.label} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${s.at * 100}%` }}>
              <motion.div
                className={`h-3.5 w-3.5 rounded-full ${s.reached ? "bg-accent-gold" : "bg-ink-faint"}`}
                data-reached={s.reached}
                data-current={s.current}
                initial={{ scale: still || !s.reached ? 1 : 0.4 }}
                animate={s.current && !still ? { scale: 1, boxShadow: GLOW } : { scale: 1 }}
                transition={{
                  scale: { delay: still ? 0 : s.at * FILL_S, type: "spring", stiffness: 420, damping: 14 },
                  boxShadow: { delay: FILL_S, duration: 1.6, repeat: Infinity, ease: "easeOut" },
                }}
              />
            </div>
          ))}
        </div>
        <div className="relative mt-3 h-4 w-full">
          {line.steps.map((s) => (
            <span
              key={s.label}
              className={`absolute -translate-x-1/2 text-xs font-bold ${s.current ? "text-accent-gold" : s.reached ? "text-ink-muted" : "text-ink-faint"}`}
              style={{ left: `${s.at * 100}%` }}
            >
              {s.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

export default EventBar;
