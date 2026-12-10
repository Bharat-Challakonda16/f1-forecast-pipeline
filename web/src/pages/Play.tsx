import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { Podium3D } from "../race3d/Race3D";
import { post } from "../api";
import { type DriverProfile, useData } from "../data";
import { DriverPic, Podium, type PodiumEntry, lastName } from "../ui";
import { FlipClock, LoadingCar } from "../motion";

type Podium3 = [string, string, string];
interface GameState {
  race: { key: string; name: string; locks_at: string; locked: boolean };
  me: { name: string; pick: Podium3 | null; rank: number | null; races: { race: string; name: string; pick: Podium3; result: Podium3; points: number; model: number | null }[] } | null;
  model_pick: Podium3 | null;
  players: number;
  pickers: number;
  leaderboard: { rank: number; name: string; points: number; races: number; beat_model: number; you: boolean }[];
  model: { points: number; races: number };
  last_result: { race: string; name: string; podium: Podium3; model_points: number | null } | null;
  drivers: { id: string; name: string; team: string }[];
  chances: Record<string, number>;
}

/** A random private key for this browser: it identifies the player, no login needed. */
function playerToken(): string {
  const fresh = () => crypto.randomUUID() + crypto.randomUUID();
  try {
    let t = localStorage.getItem("pitwall_player");
    if (!t) {
      t = fresh();
      localStorage.setItem("pitwall_player", t);
    }
    return t;
  } catch {
    return ((window as unknown as { __pitwallToken?: string }).__pitwallToken ??= fresh());
  }
}

function useCountdown(iso?: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  if (!iso) return "";
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return "";
  const d = Math.floor(ms / 86_400_000), h = Math.floor((ms % 86_400_000) / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000);
  return `${d ? `${d}d ` : ""}${h}h ${m}m`;
}

const MEDAL = ["🥇", "🥈", "🥉"];

export default function Play() {
  const token = useMemo(playerToken, []);
  const profiles = useData<DriverProfile[]>("drivers");
  const [s, setS] = useState<GameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [pick, setPick] = useState<string[]>(["", "", ""]);
  const [slot, setSlot] = useState(0);
  const [saved, setSaved] = useState(false);
  const countdown = useCountdown(s?.race.locks_at);

  const call = async (path: string, extra: object = {}) => {
    setBusy(true);
    setError(null);
    const { data, error } = await post<GameState>(path, { token, ...extra });
    setBusy(false);
    if (error || !data) {
      setError(error);
      return false;
    }
    setS(data);
    if (data.me?.pick) setPick(data.me.pick);
    return true;
  };

  useEffect(() => {
    call("/api/game/state");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prof = (id: string) => profiles?.find((p) => p.driver_id === id);
  const nm = (id: string) => s?.drivers.find((d) => d.id === id)?.name ?? id;
  const team = (id: string) => s?.drivers.find((d) => d.id === id)?.team ?? "";
  const chance = (id: string) => (s?.chances[id] != null ? `${Math.round(100 * s.chances[id])}%` : "");
  const entry = (id: string, big: string, label: string): PodiumEntry => ({
    id, name: nm(id), team: team(id), color: prof(id)?.team_color, number: prof(id)?.car_number, big, bigLabel: label,
  });
  const ready = pick.every(Boolean) && new Set(pick).size === 3;
  const place = (id: string, at = slot) => {
    const p = pick.map((x) => (x === id ? "" : x));
    p[at] = id;
    setPick(p);
    setSaved(false);
    const empty = p.findIndex((x) => !x);
    setSlot(empty >= 0 ? empty : at);
  };
  const byTeam = s ? [...s.drivers].sort((a, b) => (s.chances[b.id] ?? 0) - (s.chances[a.id] ?? 0)) : [];

  return (
    <>
      <div className="play-head">
        <div>
          <h1>Beat the model</h1>
          <p className="sub">
            Pick the podium before the race. Right driver in the right place: 3 points; a podium
            finisher in the wrong place: 1 (9 at most). The model plays too, with its three highest win chances.
          </p>
        </div>
        {s && !s.race.locked && countdown && s.race.locks_at && <div className="countdown"><span>Picks lock in</span> <FlipClock iso={s.race.locks_at} /></div>}
      </div>
      {error && <p className="notice">{error}</p>}
      {!s ? (
        !error && <LoadingCar text="Loading the game…" />
      ) : (
        <>
          <p className="caption">{s.race.name} · {s.pickers} pick{s.pickers === 1 ? "" : "s"} so far, {s.players} player{s.players === 1 ? "" : "s"}</p>
          <div className="duo podiums">
            <div>
              <h3>{s.me ? `${s.me.name}'s podium` : "Your podium"}</h3>
              <div className="pick-podium" role="group" aria-label="Your podium">
                {[1, 0, 2].map((i) => (
                  <button
                    key={i}
                    type="button"
                    className={`pick-step p${i + 1}${slot === i && !s.race.locked ? " active" : ""}`}
                    onClick={() => setSlot(i)}
                    disabled={s.race.locked || !s.me}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { const id = e.dataTransfer.getData("text/plain"); if (id) place(id, i); }}
                    style={{ "--team": pick[i] ? prof(pick[i])?.team_color ?? "var(--brand)" : "var(--border)" } as CSSProperties}
                  >
                    {pick[i] ? (
                      <DriverPic id={pick[i]} name={nm(pick[i])} color={prof(pick[i])?.team_color} kind="head" className="pick-pic" number={prof(pick[i])?.car_number} />
                    ) : (
                      <span className="pick-empty">?</span>
                    )}
                    <span className="pick-base">
                      <b>{i + 1}</b>
                      <span>{pick[i] ? lastName(nm(pick[i])) : slot === i ? "pick below" : ""}</span>
                    </span>
                  </button>
                ))}
              </div>
              {pick.some(Boolean) && (
                <Podium3D era="2026" label="Your podium picks as cars"
                  cars={pick.map((id) => (id ? { color: prof(id)?.team_color ?? "#e10600", label: lastName(nm(id)) } : null))} />
              )}
            </div>
            <div>
              <h3>The model's podium</h3>
              {s.model_pick ? (
                <Podium entries={s.model_pick.map((id) => entry(id, chance(id), "to win"))} label="The model's podium" />
              ) : (
                <p className="caption">The model's pick appears once the forecast is published.</p>
              )}
            </div>
          </div>

          {!s.me ? (
            <form className="row-actions" onSubmit={(e) => { e.preventDefault(); call("/api/game/join", { name }); }}>
              <input type="text" aria-label="Nickname" placeholder="Choose a nickname to play (3-20 characters)" value={name} maxLength={20}
                onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
              <button className="btn primary" disabled={busy || name.trim().length < 3}>Join</button>
            </form>
          ) : s.race.locked ? (
            <p className="notice">Picks are locked: the race has started.</p>
          ) : (
            <>
              <p className="caption">Tap a step, then a driver (or drag a driver onto a step).</p>
              <div className="chip-grid">
                {byTeam.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`dchip${pick.includes(d.id) ? " picked" : ""}`}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", d.id)}
                    onClick={() => place(d.id)}
                    style={{ "--team": prof(d.id)?.team_color ?? "var(--brand)" } as CSSProperties}
                  >
                    <DriverPic id={d.id} name={d.name} color={prof(d.id)?.team_color} kind="head" className="avatar" number={prof(d.id)?.car_number} />
                    <span className="dchip-name">{lastName(d.name)}</span>
                    <span className="dchip-pct">{chance(d.id)}</span>
                  </button>
                ))}
              </div>
              <div className="row-actions">
                <button className="btn primary" disabled={busy || !ready} onClick={async () => setSaved(await call("/api/game/pick", { pick }))}>
                  {s.me.pick ? "Update my podium" : "Save my podium"}
                </button>
                {saved && <span className="caption">Saved. You can change it until the lights go out.</span>}
              </div>
            </>
          )}

          {s.last_result && (
            <>
              <h2>Last race: {s.last_result.name}</h2>
              <div className="duo">
                <Podium entries={s.last_result.podium.map((id, k) => entry(id, `P${k + 1}`, "finished"))} label="The real podium" />
                <div className="result-score">
                  {s.me?.races.find((r) => r.race === s.last_result!.race) ? (() => {
                    const r = s.me!.races.find((x) => x.race === s.last_result!.race)!;
                    return (
                      <>
                        <div className="score-line"><span>You</span><b>{r.points}</b></div>
                        <div className="score-line"><span>The model</span><b>{r.model ?? "–"}</b></div>
                        {r.model != null && <p className="score-verdict">{r.points > r.model ? "✅ You beat the model!" : r.points === r.model ? "= A draw with the model" : "The model won this one"}</p>}
                      </>
                    );
                  })() : (
                    <>
                      {s.last_result.model_points != null && <div className="score-line"><span>The model scored</span><b>{s.last_result.model_points} / 9</b></div>}
                      <p className="caption">Make a pick for the next race to join the leaderboard.</p>
                    </>
                  )}
                </div>
              </div>
            </>
          )}

          <h2>Season leaderboard</h2>
          {s.leaderboard.length === 0 ? (
            <p className="caption">No races scored yet this season. The leaderboard starts after the first race with picks.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>#</th><th>Player</th><th className="num">Points</th><th className="num">Races</th><th className="num" title="Races where the player scored more than the model">Beat the model</th></tr>
                </thead>
                <tbody>
                  {s.leaderboard.map((r) => (
                    <tr key={r.rank} style={r.you ? { background: "var(--accent-wash)" } : undefined}>
                      <td>{MEDAL[r.rank - 1] ?? r.rank}</td>
                      <td>{r.name}{r.you ? " (you)" : ""}</td>
                      <td className="num"><strong>{r.points}</strong></td>
                      <td className="num">{r.races}</td>
                      <td className="num">{r.beat_model}</td>
                    </tr>
                  ))}
                  <tr>
                    <td>–</td>
                    <td><em>The model</em></td>
                    <td className="num"><strong>{s.model.points}</strong></td>
                    <td className="num">{s.model.races}</td>
                    <td className="num">–</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          <p className="caption">
            Just for fun: no prizes, no betting. Your nickname is public on the leaderboard; nothing else
            about you is stored. Your player key lives only in this browser, so playing on another device
            starts a new player.
          </p>
        </>
      )}
    </>
  );
}
