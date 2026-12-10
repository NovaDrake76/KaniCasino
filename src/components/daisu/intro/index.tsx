import { useXmasIntro } from "./XmasIntro.services";
import XmasIntroView from "./XmasIntro.view";

const XmasIntro = () => {
  const service = useXmasIntro();
  return <XmasIntroView {...service} />;
};

export default XmasIntro;
