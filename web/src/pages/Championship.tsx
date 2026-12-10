import { type CSSProperties, useEffect, useState } from "react";
import { TimingTower3D } from "../season3d/Season3D";
import { useNavigate } from "react-router-dom";
import { Loading, Missing, Pct, Team, pct } from "../components";
import { type DriverProfile, type Insights, type Season, useData } from "../data";
import { useShowAll } from "../hub";
import { AiPop, DriverPic, InfoTip, Pos, TeamPic, lastName } from "../ui";
import { CountUp, Reveal } from "../motion";

const DECIDED = 0.9995; // a position this sure in the simulations is settled
const SHOW_POSITIONS = 5; // the status board covers the top places
const MIN_SHARE = 0.02; // contenders below this are grouped as "others"
const MAX_POINTS = { drivers: 25, constructors: 43 };

interface Row {
  id: string;
  name: string;
  color?: string;
  number?: number | null;
  current_points: number;
  expected_points: number;
  points_p05: number;
  points_p95: number;
  p_title: number;
  p_top3: number;
  dist: number[];
}

/** One championship (drivers or constructors): what's decided, what's still open, and the table. */
export default function Championship({ kind }: { kind: "drivers" | "constructors" }) {
  const season = useData<Season>("season");
  const insights = useData<Insights>("insights");
  const profiles = useData<DriverProfile[]>("drivers");
  const navigate = useNavigate();
  const teamColor = (cid?: string) => season?.constructors.find((c) => c.constructor_id === cid)?.team_color;
  const rows: Row[] = !season
    ? []
    : kind === "drivers"
      ? season.drivers.map((d) => ({
          ...d,
          id: d.driver_id,
          name: d.full_name,
          color: teamColor(d.constructor_id),
          number: profiles?.find((p) => p.driver_id === d.driver_id)?.car_number ?? null,
          dist: d.rank_distribution ?? [],
        }))
      : season.constructors.map((c) => ({
          ...c,
          id: c.constructor_id,
          name: c.team_name ?? c.constructor_id,
          color: c.team_color,
          dist: c.rank_distribution ?? [],
        }));
  const { shown, button } = useShowAll(rows, 10);
  if (season === undefined) return <Loading what="championship" />;
  if (!season) return <Missing text="No championship forecast published yet." />;
  const left = season.remaining_events?.length ?? 0;
  const open = (id: string) => kind === "drivers" && navigate(`/season?view=drivers&driver=${id}`);
  const pic = (r: Row, cls: string) =>
    kind === "drivers" ? (
      <DriverPic id={r.id} name={r.name} color={r.color} kind="head" className={cls} number={r.number} />
    ) : (
      <TeamPic id={r.id} name={r.name} kind="logo" className={`logo-sm ${cls}`} fallback={<span className="swatch big" style={{ background: r.color }} />} />
    );

  // the status board: settled places and the places still being fought for
  const hasDist = rows.some((r) => r.dist.length);
  const decided: { pos: number; row: Row }[] = [];
  const contested: { pos: number; parts: { row: Row; p: number }[]; others: number }[] = [];
  if (hasDist) {
    for (let pos = 1; pos <= Math.min(SHOW_POSITIONS, rows.length); pos++) {
      const byP = rows.map((r) => ({ row: r, p: r.dist[pos - 1] ?? 0 })).sort((a, b) => b.p - a.p);
      if (byP[0].p >= DECIDED) decided.push({ pos, row: byP[0].row });
      else {
        const parts = byP.filter((x) => x.p >= MIN_SHARE).slice(0, 5);
        contested.push({ pos, parts, others: Math.max(0, 1 - parts.reduce((s, x) => s + x.p, 0)) });
      }
    }
  }
  const title = insights?.title?.[kind];

  return (
    <>
      <h1>{season.season} {kind === "drivers" ? "drivers'" : "constructors'"} championship</h1>
      <p className="sub">
        {left
          ? `${left} race weekend${left > 1 ? "s" : ""} left · up to ${MAX_POINTS[kind] * left} points still to win${kind === "drivers" ? " (plus sprints)" : ""}`
          : "The season is complete."}
      </p>
      {kind === "drivers" && rows.length > 0 && (
        <TimingTower3D onOpen={open}
          rows={[...rows].sort((a, b) => b.p_title - a.p_title).slice(0, 10).map((r) => ({ id: r.id, name: r.name, color: r.color, chance: r.p_title, points: r.current_points }))} />
      )}
      {title?.headline && (
        <p className="ai-headline">
          <strong>{title.headline}</strong>{" "}
          {title.body && (
            <InfoTip label="The full explanation" align="left">
              <AiPop t={title} />
            </InfoTip>
          )}
        </p>
      )}

      {hasDist && (
        <Reveal className="status-board">
          {decided.length > 0 && (
            <div className="sb-block">
              <div className="sb-label">Decided</div>
              {decided.map(({ pos, row }) => (
                <button type="button" key={pos} className="sb-row" onClick={() => open(row.id)} disabled={kind !== "drivers"} style={{ "--team": row.color } as CSSProperties}>
                  <span className="sb-icon" aria-hidden>{pos === 1 ? "🏆" : "🔒"}</span>
                  <Pos n={pos} lead={pos === 1} />
                  {pic(row, "avatar")}
                  <span className="sb-name">
                    {row.number != null && <span className="muted">#{row.number} </span>}
                    {kind === "drivers" ? lastName(row.name).toUpperCase() : row.name}
                  </span>
                  <span className="sb-tag">{pos === 1 ? (left ? "CHAMPION (decided)" : "CHAMPION") : "locked in"}</span>
                  <span className="sb-pts">{row.current_points.toFixed(0)} pts</span>
                </button>
              ))}
            </div>
          )}
          {contested.length > 0 && (
            <div className="sb-block">
              <div className="sb-label">Still open</div>
              {contested.map(({ pos, parts, others }) => {
                const lead = Math.max(...parts.map((x) => x.row.current_points));
                return (
                  <div key={pos} className="sb-fight">
                    <div className="sb-fight-head"><Pos n={pos} lead={pos === 1} /> {pos === 1 ? "The title" : `Who finishes P${pos}`}</div>
                    <div className="stack" role="img" aria-label={parts.map((x) => `${x.row.name} ${pct(x.p)}`).join(", ")}>
                      {parts.map((x, k) => (
                        <span key={x.row.id} style={{ flexGrow: x.p, background: x.row.color, "--i": k } as CSSProperties} title={`${x.row.name}: ${pct(x.p)}`} />
                      ))}
                      {others > 0.004 && <span style={{ flexGrow: others, background: "var(--div-mid)" }} title={`Others: ${pct(others)}`} />}
                    </div>
                    <div className="sb-contenders">
                      {parts.map((x) => (
                        <button type="button" key={x.row.id} className="sb-cont" onClick={() => open(x.row.id)} disabled={kind !== "drivers"}>
                          {pic(x.row, "avatar")}
                          <span>
                            <strong>{kind === "drivers" ? lastName(x.row.name) : x.row.name} {pct(x.p)}</strong>
                            <span className="caption">
                              {x.row.current_points.toFixed(0)} pts{x.row.current_points < lead ? ` (−${(lead - x.row.current_points).toFixed(0)})` : ""}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Reveal>
      )}

      {season.progress && season.progress.rounds.length > 1 && (
        <SeasonReplay
          progress={season.progress}
          series={season.progress[kind]}
          label={(id) => {
            const r = rows.find((x) => x.id === id);
            const n = r?.name ?? season.names[id] ?? id;
            return kind === "drivers" ? lastName(n).toUpperCase() : n;
          }}
          color={(id) => rows.find((x) => x.id === id)?.color ?? "#777"}
        />
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{kind === "drivers" ? "Driver" : "Team"}</th>
              <th className="num">Points now</th>
              <th className="num" title="Average final points over the simulations">Expected final</th>
              <th className="num" title="90% of simulated seasons end inside this range">Likely range</th>
              <th className="num">Title</th>
              <th className="num">Top 3</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>
                  {kind === "drivers" ? (
                    <button type="button" className="name-cell" onClick={() => open(r.id)}>
                      {pic(r, "avatar")}
                      <span>{r.name}</span>
                    </button>
                  ) : (
                    <span className="name-cell static">
                      {pic(r, "")}
                      <Team name={r.name} color={r.color} />
                    </span>
                  )}
                </td>
                <td className="num">{r.current_points.toFixed(0)}</td>
                <td className="num">{r.expected_points.toFixed(0)}</td>
                <td className="num">{r.points_p05.toFixed(0)}–{r.points_p95.toFixed(0)}</td>
                <td className="num"><Pct v={r.p_title} /></td>
                <td className="num"><Pct v={r.p_top3} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {button}
      <p className="caption">
        Each simulated season keeps one set of "how wrong are our estimates" for every car and
        driver for all remaining races, so a car that is secretly faster stays faster all season.
        That keeps the title odds from being overconfident.
      </p>
    </>
  );
}

const REPLAY_TOP = 10;
const REPLAY_STEP_MS = 850;

/** The season so far replayed round by round: the points bars race and swap places. */
function SeasonReplay({
  progress,
  series,
  label,
  color,
}: {
  progress: NonNullable<Season["progress"]>;
  series: Record<string, number[]>;
  label: (id: string) => string;
  color: (id: string) => string;
}) {
  const last = progress.rounds.length - 1;
  const [at, setAt] = useState(last);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    if (at >= last) { setPlaying(false); return; }
    const t = window.setTimeout(() => setAt((a) => a + 1), REPLAY_STEP_MS);
    return () => window.clearTimeout(t);
  }, [playing, at, last]);
  const ids = Object.keys(series);
  const ranked = ids
    .map((id) => ({ id, pts: series[id][at] ?? 0 }))
    .sort((a, b) => b.pts - a.pts || label(a.id).localeCompare(label(b.id)));
  const shown = new Set(ranked.slice(0, REPLAY_TOP).map((x) => x.id));
  const top = Math.max(1, ...ids.map((id) => series[id][last] ?? 0)); // bars grow all season
  const ev = progress.rounds[at];
  const play = () => {
    if (playing) return setPlaying(false);
    if (at >= last) setAt(0);
    setPlaying(true);
  };
  return (
    <div className="card replay">
      <div className="replay-head">
        <button type="button" className="btn primary" onClick={play}>
          {playing ? "⏸ Pause" : at >= last ? "▶ Replay the season" : "▶ Play"}
        </button>
        <div className="replay-round">
          <strong>Round {ev.round}</strong> · {ev.event_name.replace(/ Grand Prix$/, " GP")}
        </div>
        <input
          type="range" min={0} max={last} value={at} aria-label="Round"
          onChange={(e) => { setPlaying(false); setAt(+e.target.value); }}
        />
      </div>
      <div className="replay-bars" style={{ height: `${REPLAY_TOP * 30}px` }} role="list" aria-label={`Points after round ${ev.round}`}>
        {ranked.map((x, k) => (
          <div
            key={x.id}
            role="listitem"
            className={`replay-row${shown.has(x.id) ? "" : " gone"}`}
            style={{ transform: `translateY(${Math.min(k, REPLAY_TOP) * 30}px)`, "--c": color(x.id) } as CSSProperties}
          >
            <span className="replay-pos">{k + 1}</span>
            <span className="replay-name">{label(x.id)}</span>
            <span className="replay-track">
              <span className="replay-bar" style={{ width: `${(85 * x.pts) / top}%` }} />
              <span className="replay-pts"><CountUp text={x.pts.toFixed(0)} ms={REPLAY_STEP_MS - 100} /></span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
