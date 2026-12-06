// Loads the published forecast files (served at /data/<name>.json, copied from site_data/).
import { useEffect, useState } from "react";
import { trackLoad } from "./motion";

const cache = new Map<string, Promise<unknown>>();

export function loadData<T>(name: string): Promise<T | null> {
  if (!cache.has(name)) {
    cache.set(
      name,
      trackLoad(
        fetch(`/data/${name}.json`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ),
    );
  }
  return cache.get(name) as Promise<T | null>;
}

/** undefined while loading, null if the file isn't published. */
export function useData<T>(name: string): T | null | undefined {
  const [v, setV] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadData<T>(name).then((d) => live && setV(d));
    return () => {
      live = false;
    };
  }, [name]);
  return v;
}

// ------------------------------------------------------------------ shapes

export interface Meta {
  generated_at: string;
  model_version: string;
  sims: number;
  event: string;
  latest_stage: string;
}

export interface ForecastRow {
  driver_id: string;
  code: string;
  full_name: string;
  constructor_id: string;
  team_name: string;
  team_color?: string;
  p_pole?: number | null;
  p_top3_grid?: number | null;
  p_win: number;
  p_podium: number;
  p_points: number;
  p_dnf: number;
  expected_position?: number;
}

export interface NextRace {
  event: {
    season: number;
    round: number;
    event_name: string;
    circuit_id: string;
    race_date: string;
    is_sprint?: boolean;
    circuit_name?: string;
    country?: string;
  };
  stages: { stage: string; label: string }[];
  latest_stage: string;
  laps?: number;
  forecasts: Record<string, ForecastRow[]>;
  strategies?: Record<string, { strategy: string; share: number }[]>;
  /** the tyre plans that work best in the simulated races (best first) */
  best_strategies?: { strategy: string; stops: number; places_gained: number; win_share: number; use_share: number }[];
  weather?: {
    p_wet_quali?: number;
    p_wet_race?: number;
    track_temp_c?: number;
    sessions?: { session: string; lead_days?: number; forecast_mm?: number }[];
  };
  news?: {
    grid_penalties?: { driver_id: string; places: number; reason?: string; url: string }[];
    upgrades?: { constructor_id: string; component?: string; reason?: string; url: string }[];
    headlines?: {
      kind: string;
      driver_id?: string;
      constructor_id?: string;
      title: string;
      url: string;
      site?: string;
    }[];
  };
}

/** A race on the calendar from the next one on; races after the next carry an early
 *  forecast (as things stand today: no practice or qualifying yet). */
export interface CalendarRace {
  season: number;
  round: number;
  event_name: string;
  circuit_id: string;
  circuit_name?: string | null;
  country?: string | null;
  race_date: string;
  is_sprint?: boolean;
  lat?: number | null;
  lon?: number | null;
  next?: boolean;
  forecast?: ForecastRow[];
}
export interface Future {
  generated_at: string;
  data_cutoff: string;
  sims: number;
  races: CalendarRace[];
}
export const raceKey = (r: { season: number; round: number }) => `${r.season}-${String(r.round).padStart(2, "0")}`;

export interface Standing {
  /** chance of finishing in each position, index 0 = P1 */
  rank_distribution?: number[] | null;
  current_points: number;
  expected_points: number;
  points_p05: number;
  points_p95: number;
  p_title: number;
  p_top3: number;
  constructor_id: string;
  team_name?: string;
  team_color?: string;
}

export interface Season {
  season: number;
  drivers: (Standing & { driver_id: string; full_name: string })[];
  constructors: Standing[];
  remaining_events: { round: number; event_name: string }[];
  names: Record<string, string>;
  /** points after every round so far (race + sprint), for the season replay */
  progress?: {
    rounds: { round: number; event_name: string }[];
    drivers: Record<string, number[]>;
    constructors: Record<string, number[]>;
  };
}

export interface AiText {
  headline?: string;
  body?: string;
  key_points?: string[];
}

export interface Insights {
  race_brief?: { event?: string; stages?: Record<string, AiText> };
  /** per stage, per driver: why they're on the podium */
  podium_why?: { event?: string; stages?: Record<string, Record<string, AiText>> };
  reviews?: (AiText & { verdict?: string; race?: string })[];
  title?: Record<string, AiText>;
  drivers?: Record<
    string,
    { summary?: string; strengths?: string[]; weaknesses?: string[]; uncertainty?: string }
  >;
}

export type Badge = { stat: string; basis: "total" | "rate"; level: "record" | "joint_record" | "grid" };

export interface CareerRow {
  season: number;
  team: string;
  position: number | null;
  points: number | null;
  starts: number;
  wins: number;
  podiums: number;
  poles: number;
  sprint_wins: number;
  so_far: boolean;
}

export interface DriverProfile {
  driver_id: string;
  full_name: string;
  constructor_id?: string;
  team_name: string;
  team_color?: string;
  car_number?: number | null;
  traits: {
    trait: string;
    grid_rank: number | null;
    grid_size: number;
    verdict: string;
    data: string;
    rating?: number | null;
    rating_low?: number | null;
    rating_high?: number | null;
    tier?: string | null;
  }[];
  overall?: number | null;
  overall_tier?: string | null;
  strengths?: string[];
  weaknesses?: string[];
  rating_can_move?: boolean;
  bio?: { nationality?: string; country_code?: string; permanent_number?: number | null; date_of_birth?: string | null } | null;
  honours?: { titles: number[]; best: { position: number; season: number } | null };
  totals?: { titles: number; wins: number; podiums: number; poles: number; sprint_wins: number; starts: number };
  rates?: { win_rate: number | null; podium_rate: number | null; pole_rate: number | null };
  teams?: string[];
  badges?: Badge[];
  rising?: string | null;
  career?: CareerRow[];
}

/** The pit lane (metres, same coordinates as the outline); entry / exit as lap fractions. */
export interface PitLane { x: number[]; y: number[]; entry_f: number; exit_f: number }
export interface Tracks {
  outlines: Record<string, { season: number; length_m: number; x: number[]; y: number[]; pit?: PitLane }>;
  locations: Record<string, { lat: number; lon: number; name: string; country: string }>;
}

export interface AccuracyRow {
  season: number;
  stage: string;
  method: string;
  metric: string;
  value: number;
  n_events: number;
}

export interface TrackStage {
  stage: string;
  model_version: string;
  favourite: string;
  favourite_win_pct: number;
  favourite_finished: number;
  winner_win_pct: number;
  winner_model_rank: number;
  winner_hit: boolean;
  podium_hits: number;
  log_loss_win: number;
}

export interface TrackRecord {
  races: { race: string; race_date: string; winner: string; podium: string[]; stages: TrackStage[] }[];
  summary: Record<string, { races: number; favourite_won: number; podium_hits_pct: number; log_loss_win: number; backtest: Record<string, number> }>;
  /** per stage: each shadow model vs the published forecast, on the races both were scored */
  models?: Record<string, ModelDuel[]>;
}
export interface DuelSide { favourite_won: number; podium_hits_pct: number; log_loss_win: number }
export interface ModelDuel { model_version: string; races: number; shadow: DuelSide; published: DuelSide }
