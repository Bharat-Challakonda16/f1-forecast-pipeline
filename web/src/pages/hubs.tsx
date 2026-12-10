// The five top-level tabs. Each is a switch over the pages it holds (see hub.tsx).
import { SeasonCalendar } from "../season3d/Season3D";
import { Hub } from "../hub";
import About from "./About";
import { Backtest, LiveRecordPage } from "./Accuracy";
import Championship from "./Championship";
import Drivers from "./Drivers";
import NextRace from "./NextRace";
import RulesLab from "./RulesLab";
import Watch from "./Watch";
import WhatIf from "./WhatIf";

export const RaceTab = () => (
  <Hub label="Race" views={[
    { id: "forecast", label: "Forecast", el: <NextRace /> },
    { id: "simulate", label: "Simulate the race", el: <Watch /> },
  ]} />
);

export const SeasonTab = () => (
  <Hub label="Season" views={[
    { id: "drivers-title", label: "Drivers' title", el: <Championship kind="drivers" /> },
    { id: "constructors", label: "Constructors", el: <Championship kind="constructors" /> },
    { id: "drivers", label: "Driver profiles", el: <Drivers /> },
    { id: "calendar", label: "Calendar", el: <SeasonCalendar /> },
  ]} />
);

export const LabTab = () => (
  <Hub label="Lab" views={[
    { id: "race", label: "Change this race", el: <WhatIf /> },
    { id: "rules", label: "Change the rules", el: <RulesLab /> },
  ]} />
);

export const TrustTab = () => (
  <Hub label="Trust" views={[
    { id: "live", label: "Live record", el: <LiveRecordPage /> },
    { id: "backtest", label: "Backtest", el: <Backtest /> },
    { id: "how", label: "How it works", el: <About /> },
  ]} />
);
