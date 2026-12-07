import type { Era, PartId } from "./parts";
import type { Level } from "../common";

export const ERAS: { id: Era; label: string; tag: string }[] = [
  { id: "2021", label: "2017–2021", tag: "Wings & bargeboards" },
  { id: "2022", label: "2022–2025", tag: "Ground effect" },
  { id: "2026", label: "2026 on", tag: "Active aero & 50/50 power" },
];

export interface Spec { label: string; values: Record<Era, string> }
export const SPECS: Spec[] = [
  { label: "Minimum weight (with driver)", values: { "2021": "752 kg", "2022": "798 kg", "2026": "768 kg" } },
  { label: "Maximum width", values: { "2021": "2.0 m", "2022": "2.0 m", "2026": "1.9 m" } },
  { label: "Maximum wheelbase", values: { "2021": "no limit (~3.6–3.7 m)", "2022": "3.6 m", "2026": "3.4 m" } },
  { label: "Wheel rims", values: { "2021": "13-inch", "2022": "18-inch", "2026": "18-inch, narrower tyres" } },
  { label: "Main source of downforce", values: { "2021": "Wings and bargeboards", "2022": "The floor (Venturi tunnels)", "2026": "Shared; much less in total" } },
  { label: "Overtaking help", values: { "2021": "DRS", "2022": "DRS", "2026": "Overtake mode (extra electric power)" } },
  { label: "Electric power (MGU-K)", values: { "2021": "120 kW", "2022": "120 kW", "2026": "350 kW" } },
  { label: "MGU-H", values: { "2021": "Yes", "2022": "Yes", "2026": "Removed" } },
];

type Deep = Record<Level, string>;
export interface PartInfo {
  id: PartId;
  name: string;
  short: string;
  basics: Deep;
  era: Record<Era, string>;
}

export const PARTS: PartInfo[] = [
  {
    id: "frontwing",
    name: "Front wing",
    short: "The first thing the air touches",
    basics: {
      rookie: "An upside-down wing at the very front. It pushes the nose into the road so the car turns into corners, and it steers the air around the front tyres.",
      engineer: "Makes front downforce (roughly a quarter of the total) and sets the car's balance: more front wing = a sharper nose. Just as important, it shapes the airflow sent to everything behind it, especially the wake of the front tyres.",
      expert: "Multi-element wing running in ground effect: lower ride height raises its load. Its tip vortices and flap profiles decide whether the front tyre wake is pushed outward ('outwash') or kept inboard, which changes how clean the air reaching the floor is. Drivers adjust the flap angle in pit stops to tune balance.",
    },
    era: {
      "2021": "Up to five elements with complex endplates, built to throw the tyre wake outwards (outwash). Great for the car itself, terrible for the car behind.",
      "2022": "Four simpler elements joined straight onto the nose, with rules that stop outwash. The wake stays narrow, so following is easier.",
      "2026": "100 mm narrower, and the top flaps move: they open on straights (Straight mode) and close for corners (Corner mode), in step with the rear wing.",
    },
  },
  {
    id: "nose",
    name: "Nose",
    short: "Crash structure and air guide",
    basics: {
      rookie: "The pointy front. It carries the front wing and is built to crush in a crash, soaking up the hit before it reaches the driver's legs.",
      engineer: "A carbon crash structure that must pass FIA impact tests. Its height and shape decide how much air flows underneath towards the floor.",
      expert: "The nose length and tip height are tightly ruled for crash energy absorption; teams shape the underside and 'cape' areas to feed the floor inlets. A short nose saves weight but needs a stiffer structure to pass the test.",
    },
    era: {
      "2021": "High noses with turning vanes underneath to feed the bargeboards and floor.",
      "2022": "The front wing now attaches directly; the nose is lower and simpler.",
      "2026": "New, stronger impact rules split the crash test into stages, so a second hit is also absorbed.",
    },
  },
  {
    id: "cockpit",
    name: "Cockpit & halo",
    short: "The driver's survival cell",
    basics: {
      rookie: "The driver sits in a carbon tub almost lying down. The curved bar over their head is the halo: it stops wheels and debris hitting them.",
      engineer: "The monocoque (survival cell) is the strongest part of the car. The titanium halo, compulsory since 2018, can hold loads around the weight of a London bus. It has already saved lives, such as Grosjean's fiery 2020 crash and Zhou's 2022 rollover.",
      expert: "The halo is a single titanium structure of a few kilograms, tested to around 125 kN from above and the side. Teams fair it with small aero shapes. Seats are moulded to each driver; the steering wheel holds the controls for brake bias, differential, engine modes and radio.",
    },
    era: {
      "2021": "Halo since 2018. The survival cell is much like today's.",
      "2022": "Very similar cockpit; stronger roll-hoop rules after Zhou's crash came in from 2023.",
      "2026": "Tougher roll-hoop and side-impact tests again.",
    },
  },
  {
    id: "bodywork",
    name: "Engine cover & airbox",
    short: "Wraps the engine, feeds it air",
    basics: {
      rookie: "The hump behind the driver covers the engine. The hole above the driver's head is the airbox: the engine breathes through it.",
      engineer: "The airbox ram-feeds the engine and coolers. The engine cover is shrink-wrapped as tight as possible around the power unit so air flows cleanly to the rear wing and beam wing.",
      expert: "Packaging is a fight between cooling (bigger outlets cost drag) and clean flow to the rear. Teams bring different cooling bodywork for hot and cold races. The 'coke-bottle' narrowing at the back speeds the air towards the diffuser region.",
    },
    era: {
      "2021": "Tight 'coke-bottle' rear and a shark-fin style engine cover.",
      "2022": "Wider, flatter covers; some teams added gills to dump heat.",
      "2026": "More cooling for the bigger battery and motor in a smaller car.",
    },
  },
  {
    id: "sidepods",
    name: "Sidepods",
    short: "Radiators, and a big aero tool",
    basics: {
      rookie: "The bulges on each side hold the radiators that cool the engine. Their shape also guides the air along the car.",
      engineer: "Inlets feed radiators for water, oil, charge air and the hybrid system. Each team's sidepod shape sends air to the floor edge or over the top towards the rear.",
      expert: "Side-impact structures sit inside them. Small inlets help aero but need efficient coolers. Shapes range from 'downwash' (air guided down to the floor edge) to tiny 'zero-pod' concepts, all chasing the same floor performance.",
    },
    era: {
      "2021": "Small, tightly packaged pods, with complex bargeboards and vanes in front of them to manage airflow.",
      "2022": "Bargeboards banned. Sidepods became the big design difference between teams.",
      "2026": "Smaller cars, more electric cooling: the shapes change again.",
    },
  },
  {
    id: "floor",
    name: "Floor & diffuser",
    short: "The hidden giant wing",
    basics: {
      rookie: "The flat-looking bottom of the car is not flat at all. Air rushing under it sucks the car to the road. The upswept part at the back is the diffuser.",
      engineer: "Low pressure under the car pulls it down. The diffuser at the back slows the air back to normal speed, which keeps the suction strong. A wooden-composite plank underneath must not wear more than 1 mm, so teams can't run too low.",
      expert: "Floor performance depends on ride height, rake and how well the edges are 'sealed' by vortices. Too low and the flow stalls: in the ground-effect era that caused porpoising. The plank and skid wear are checked after every race.",
    },
    era: {
      "2021": "A flat floor with a stepped plank and a small diffuser. Most grip came from the wings instead. The 2021 floor was trimmed ahead of the rear tyres to cut downforce.",
      "2022": "Two Venturi tunnels under the floor: ground effect returns as the main downforce source. Less sensitive to the car in front, but prone to porpoising.",
      "2026": "Partly flat floor with shorter tunnels: less ground effect, so cars can ride a bit higher and porpoising is less of a risk.",
    },
  },
  {
    id: "rearwing",
    name: "Rear wing",
    short: "Big grip, big drag",
    basics: {
      rookie: "The tall wing at the back pushes the rear tyres into the road. A flap in it can open on straights to go faster.",
      engineer: "Makes rear downforce and a lot of drag. Teams bring small wings for fast tracks like Monza and big ones for Monaco. The beam wing below it works with the diffuser.",
      expert: "The rear wing's low-pressure wake helps pull air out of the diffuser. The opening flap cuts drag by stalling the wing; the slot gap is ruled (85 mm for DRS). The endplate shape decides how strong the tip vortices are.",
    },
    era: {
      "2021": "Flat, square wing with DRS: the flap opens when within one second of the car ahead in a DRS zone.",
      "2022": "Rounded wing tips joined to the bodywork throw the wake high, over the car behind. DRS stays.",
      "2026": "No DRS and no beam wing. The flap opens on every straight for everyone (Straight mode) to save energy, and closes in corners.",
    },
  },
  {
    id: "wheels",
    name: "Wheels & tyres",
    short: "Four hand-sized contact patches",
    basics: {
      rookie: "All the grip from the engine, brakes and wings goes through four patches of rubber, each about the size of your hand. Tyres come in soft (fast, wears quickly) to hard (slower, lasts longer).",
      engineer: "Pirelli brings three dry compounds each weekend from a range of six, plus intermediates and wets. Tyres only grip in a narrow temperature window, which is why drivers weave and teams use warming blankets.",
      expert: "Grip comes from adhesion and hysteresis in the rubber; too cold it slides, too hot it overheats and wears (thermal degradation). Sidewall flex used to be a big part of the car's suspension; low-profile tyres changed that.",
    },
    era: {
      "2021": "13-inch rims with tall, soft sidewalls that flexed a lot, which made them part of the suspension and hard to model.",
      "2022": "18-inch rims with low-profile tyres and wheel covers. Less flex, more predictable, and the tyres overheat less when sliding.",
      "2026": "Still 18-inch, but narrower: about 25 mm at the front and 30 mm at the rear, to save weight and drag.",
    },
  },
  {
    id: "brakes",
    name: "Brakes",
    short: "1,000 °C carbon discs",
    basics: {
      rookie: "Carbon brake discs glow orange at over 1,000 °C. An F1 car can stop from 300 km/h in about four seconds, with the driver feeling about five times their body weight.",
      engineer: "Carbon-carbon discs and pads work best when very hot. Ducts feed them cooling air through hundreds of tiny holes. At the rear, 'brake-by-wire' blends the friction brakes with the MGU-K, which turns braking energy into electricity.",
      expert: "Disc temperature is managed with duct size per track. Brake bias (front/rear split) is changed by the driver corner to corner. The brake ducts also carry aero shapes and help manage tyre temperatures.",
    },
    era: {
      "2021": "Smaller discs inside 13-inch wheels.",
      "2022": "Bigger discs (front up to about 330 mm) fit inside the 18-inch wheels.",
      "2026": "The much stronger MGU-K does more of the rear braking while harvesting energy.",
    },
  },
  {
    id: "suspension",
    name: "Suspension",
    short: "Keeps the floor at the right height",
    basics: {
      rookie: "The thin arms connect the wheels to the car. They let the wheels move over bumps while keeping the car steady and low.",
      engineer: "Wishbones and push- or pull-rods link the wheels to springs and dampers inside the car. The main job today is controlling ride height so the floor works, while staying stable over kerbs.",
      expert: "Push-rod vs pull-rod is a packaging and aero choice. Anti-dive and anti-squat geometry hold the platform under braking and acceleration. The arms are aerofoil-shaped and add to the airflow management.",
    },
    era: {
      "2021": "Very stiff, high-rake cars (rear higher than front) with clever hydraulic tricks.",
      "2022": "Hydraulic suspension tricks banned; the ground-effect floor forced very stiff, low setups.",
      "2026": "Less ground effect lets the cars run a bit softer and higher again.",
    },
  },
  {
    id: "powerunit",
    name: "Power unit",
    short: "Engine, motor and battery working together",
    basics: {
      rookie: "Not just an engine: a small 1.6-litre V6 with a turbo, plus an electric motor and a battery. It recycles energy from braking to give extra power.",
      engineer: "The V6 turbo burns fuel; the MGU-K (motor-generator on the crank) harvests braking energy into the battery and gives it back as boost. Until 2025 the MGU-H on the turbo also recovered heat energy from the exhaust.",
      expert: "These are among the most efficient engines in the world, turning more than half of the fuel's energy into power. Energy rules limit how much can be harvested and deployed per lap; teams plan where to spend it, and 'clipping' happens when the battery runs out at the end of a straight.",
    },
    era: {
      "2021": "V6 turbo + MGU-K (120 kW) + MGU-H. About 1,000 hp in total.",
      "2022": "Same layout, now on E10 fuel (10% sustainable ethanol).",
      "2026": "MGU-H removed, MGU-K almost triples to 350 kW: close to a 50/50 split of engine and electric power, on 100% sustainable fuel.",
    },
  },
];

// colour schemes for the 3D cars: classic F1 looks, named by colour (no team names or logos)
export interface Livery { id: string; name: string; primary: string; secondary: string; accent: string; wing: string }
export const LIVERIES: Livery[] = [
  { id: "pitwall", name: "Pitwall red", primary: "#e10600", secondary: "#15151e", accent: "#ffffff", wing: "#15151e" },
  { id: "scarlet", name: "Scarlet", primary: "#c8001e", secondary: "#c8001e", accent: "#ffd400", wing: "#111114" },
  { id: "silver", name: "Silver arrow", primary: "#c3c8ce", secondary: "#0d0d0f", accent: "#00d2be", wing: "#0d0d0f" },
  { id: "papaya", name: "Papaya", primary: "#ff8000", secondary: "#101820", accent: "#47c7fc", wing: "#101820" },
  { id: "midnight", name: "Midnight blue", primary: "#1b2b5c", secondary: "#0e1633", accent: "#ffcc00", wing: "#e3001b" },
  { id: "green", name: "Racing green", primary: "#00594f", secondary: "#0b0f0e", accent: "#cedc00", wing: "#0b0f0e" },
  { id: "blue", name: "French blue", primary: "#0090ff", secondary: "#0a1d3a", accent: "#ff87bc", wing: "#0a1d3a" },
  { id: "white", name: "Clean white", primary: "#e8ebf0", secondary: "#e8ebf0", accent: "#e8ebf0", wing: "#22252c" },
];
