import { PART, XMAS } from "../daisuArtFiles";
import { ART_HEIGHT, ART_WIDTH } from "../daisuParts";
import { HAT_HEADROOM } from "../xmasParts";
import { EXPRESSIONS, type Expression } from "../daisuFace";

const layer = "pointer-events-none absolute inset-0 h-full w-full";
const HAT = { top: `${-HAT_HEADROOM * 100}%`, height: `${(1 + HAT_HEADROOM) * 100}%` };

// her drawing at one size for the whole talk: the hat and the ribbon are put on her, nothing else moves
const IntroFigure = ({ expression, jolly, className }: { expression: Expression; jolly: boolean; className?: string }) => {
  const look = EXPRESSIONS[expression];
  return (
    <div className={`relative select-none ${className || ""}`} style={{ aspectRatio: `${ART_WIDTH} / ${ART_HEIGHT}` }} data-expression={expression} data-jolly={jolly}>
      <img src={PART("base")} alt="" draggable={false} className={layer} />
      <img src={PART("jar-4")} alt="" draggable={false} className={layer} />
      <img src={XMAS("ribbon")} alt="" draggable={false} className={layer} style={{ visibility: jolly ? "visible" : "hidden" }} />
      {(["normal", "smug"] as const).map((eyes) => (
        <img key={eyes} src={PART(`eyes-${eyes}`)} alt="" draggable={false} className={layer} style={{ visibility: eyes === look.eyes ? "visible" : "hidden" }} />
      ))}
      {(["neutral", "smug", "angry"] as const).map((brows) => (
        <img key={brows} src={PART(`brows-${brows}`)} alt="" draggable={false} className={layer} style={{ visibility: brows === look.brows ? "visible" : "hidden" }} />
      ))}
      {(["closed", "smug"] as const).map((mouth) => (
        <img key={mouth} src={PART(`mouth-${mouth}`)} alt="" draggable={false} className={layer} style={{ visibility: mouth === look.rest ? "visible" : "hidden" }} />
      ))}
      <img src={XMAS("hat")} alt="" draggable={false} className="pointer-events-none absolute left-0 w-full" style={{ ...HAT, visibility: jolly ? "visible" : "hidden" }} />
    </div>
  );
};

export default IntroFigure;
