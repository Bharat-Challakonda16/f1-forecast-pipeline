import { useEffect, useMemo, useState } from "react";
import { post } from "../api";

type Podium = [string, string, string];
interface GameState {
  race: { key: string; name: string; locks_at: string; locked: boolean };
  me: { name: string; pick: Podium | null; rank: number | null; races: { race: string; name: string; pick: Podium; result: Podium; points: number; model: number | null }[] } | null;
  model_pick: Podium | null;
  players: number;
  pickers: number;
  leaderboard: { rank: number; name: string; points: number; races: number; beat_model: number; you: boolean }[];
  model: { points: number; races: number };
  last_result: { race: string; name: string; podium: Podium; model_points: number | null } | null;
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

const PLACES = ["P1", "P2", "P3"];

export default function Play() {
  const token = useMemo(playerToken, []);
  const [s, setS] = useState<GameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [pick, setPick] = useState<string[]>(["", "", ""]);
  const [saved, setSaved] = useState(false);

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

  const nm = (id: string) => s?.drivers.find((d) => d.id === id)?.name ?? id;
  const pct = (id: string) => (s?.chances[id] != null ? `${Math.round(100 * s.chances[id])}%` : "");
  const lock = s ? new Date(s.race.locks_at) : null;
  const ready = pick.every(Boolean) && new Set(pick).size === 3;

  return (
    <>
      <h1>Beat the model</h1>
      <p className="sub">
        Pick the podium for the next race before it starts. Right driver in the right place:
        3 points; a podium finisher in the wrong place: 1 point (9 at most). Our model plays
        too, with its three highest win chances. Can you beat it over a season?
      </p>
      {error && <p className="notice">{error}</p>}
      {!s ? (
        !error && <p className="loading"><span className="spinner" aria-hidden />Loading the game…</p>
      ) : (
        <>
          <div className="card">
            <h2 style={{ marginTop: 0 }}>{s.race.name}</h2>
            <p className="caption">
              {s.race.locked ? "Picks are locked: the race has started." : `Picks lock at the race start: ${lock?.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (your time).`}{" "}
              {s.pickers} pick{s.pickers === 1 ? "" : "s"} so far, {s.players} player{s.players === 1 ? "" : "s"}.
            </p>

            {s.model_pick && (
              <p>
                <strong>The model picks:</strong> {s.model_pick.map((d, i) => `${PLACES[i]} ${nm(d)} (${pct(d)} to win)`).join(" · ")}
              </p>
            )}

            {!s.me ? (
              <form className="row-actions" onSubmit={(e) => { e.preventDefault(); call("/api/game/join", { name }); }}>
                <input type="text" aria-label="Nickname" placeholder="Choose a nickname (3-20 characters)" value={name} maxLength={20}
                  onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
                <button className="btn primary" disabled={busy || name.trim().length < 3}>Join</button>
              </form>
            ) : s.race.locked ? (
              <p>
                <strong>Your pick:</strong> {s.me.pick ? s.me.pick.map((d, i) => `${PLACES[i]} ${nm(d)}`).join(" · ") : "you didn't pick for this race."}
              </p>
            ) : (
              <>
                <p>Playing as <strong>{s.me.name}</strong>{s.me.rank ? `, ranked ${s.me.rank} this season` : ""}.</p>
                <div className="controls">
                  {PLACES.map((place, i) => (
                    <div className="control" key={place}>
                      <label htmlFor={`pick${i}`}>{place}</label>
                      <select id={`pick${i}`} value={pick[i]} onChange={(e) => { const p = [...pick]; p[i] = e.target.value; setPick(p); setSaved(false); }}>
                        <option value="">Choose a driver…</option>
                        {[...s.drivers].sort((a, b) => a.name.localeCompare(b.name)).map((d) => (
                          <option key={d.id} value={d.id} disabled={pick.includes(d.id) && pick[i] !== d.id}>
                            {d.name} ({d.team}){pct(d.id) ? `, ${pct(d.id)}` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <div className="row-actions">
                  <button className="btn primary" disabled={busy || !ready} onClick={async () => setSaved(await call("/api/game/pick", { pick }))}>
                    {s.me.pick ? "Update my podium" : "Save my podium"}
                  </button>
                  {saved && <span className="caption">Saved. You can change it until the race starts.</span>}
                </div>
              </>
            )}
          </div>

          {s.last_result && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Last result: {s.last_result.name}</h3>
              <p>Podium: {s.last_result.podium.map((d, i) => `${PLACES[i]} ${nm(d)}`).join(" · ")}</p>
              {s.last_result.model_points != null && <p className="caption">The model scored {s.last_result.model_points} of 9.</p>}
            </div>
          )}

          {s.me && s.me.races.length > 0 && (
            <>
              <h2>Your season</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Race</th><th>Your podium</th><th className="num">You</th><th className="num">Model</th></tr>
                  </thead>
                  <tbody>
                    {s.me.races.map((r) => (
                      <tr key={r.race}>
                        <td>{r.name}</td>
                        <td>{r.pick.map((d) => nm(d).split(" ").slice(-1)[0]).join(", ")}</td>
                        <td className="num"><strong>{r.points}</strong></td>
                        <td className="num">{r.model ?? "–"}{r.model != null && (r.points > r.model ? " ✅" : r.points === r.model ? " =" : "")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
                      <td><span className={`pos${r.rank === 1 ? " lead" : ""}`}>{r.rank}</span></td>
                      <td>{r.name}{r.you ? " (you)" : ""}</td>
                      <td className="num"><strong>{r.points}</strong></td>
                      <td className="num">{r.races}</td>
                      <td className="num">{r.beat_model}</td>
                    </tr>
                  ))}
                  <tr>
                    <td className="num">–</td>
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
