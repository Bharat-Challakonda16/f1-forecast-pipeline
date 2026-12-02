// Beat the model: the rules (pure; game.ts stores picks and results).
// A pick is a podium in order. Right driver in the right place: 3 points; a podium
// finisher in the wrong place: 1 point. The model plays by the same rules with its three
// highest win chances, frozen when the race starts.

export type Podium = [string, string, string];

export const MAX_POINTS = 9;

export function score(pick: Podium, result: Podium): number {
  let pts = 0;
  pick.forEach((d, i) => {
    if (d === result[i]) pts += 3;
    else if (result.includes(d)) pts += 1;
  });
  return pts;
}

/** The model's podium: its three highest win chances, in that order. */
export function modelPick(rows: { driver_id: string; p_win: number }[]): Podium | null {
  const top = [...rows].sort((a, b) => b.p_win - a.p_win).slice(0, 3).map((r) => r.driver_id);
  return top.length === 3 ? (top as Podium) : null;
}

export function validPick(pick: unknown, drivers: Set<string>): pick is Podium {
  return (
    Array.isArray(pick) &&
    pick.length === 3 &&
    pick.every((d) => typeof d === "string" && drivers.has(d)) &&
    new Set(pick).size === 3
  );
}

const RESERVED = /^(model|pitwall|pitwall ?ai|admin|moderator|f1|formula ?1|fia)$/i;
// a short list of words not allowed in public nicknames (checked without spaces/symbols)
const BLOCKED = [
  "fuck", "shit", "cunt", "nigg", "fag", "rape", "nazi", "hitler", "whore", "slut", "dick",
  "pussy", "bitch", "bastard", "retard", "kys", "porn",
];

/** Why a nickname can't be used, or null if it's fine. */
export function nameProblem(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 20) return "Use 3 to 20 characters.";
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(name)) return "Use letters, numbers, spaces, dots, dashes or underscores.";
  if (RESERVED.test(name)) return "That name is reserved.";
  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/0/g, "o").replace(/1/g, "i").replace(/3/g, "e").replace(/4/g, "a").replace(/5/g, "s");
  if (BLOCKED.some((w) => flat.includes(w))) return "Please choose another name.";
  return null;
}

export const cleanName = (raw: string) => raw.trim().replace(/\s+/g, " ");

/** When picks lock: the race start (UTC); if unknown, noon UTC on race day. */
export function locksAt(event: { race_start_utc?: string | null; race_date: string }): Date {
  if (event.race_start_utc) {
    const t = new Date(event.race_start_utc.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(event.race_start_utc) ? event.race_start_utc : `${event.race_start_utc}Z`);
    if (!Number.isNaN(t.getTime())) return t;
  }
  return new Date(`${event.race_date}T12:00:00Z`);
}

export const raceKey = (season: number, round: number) => `${season}-${String(round).padStart(2, "0")}`;
