import { type CSSProperties, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Loading, Missing, pct } from "../components";
import { type Badge, type DriverProfile, type Insights, type NextRace, type Season, useData } from "../data";
import { useShowAll } from "../hub";
import { DriverPic, Flag, InfoTip, Pos, Slot, TeamPic, lastName } from "../ui";
import { CountUp, Gauge, Reveal, tilt } from "../motion";

const TRAITS: Record<string, string> = {
  quali_pace: "Qualifying pace",
  race_pace: "Race pace",
  starts: "Starts",
  tyre_wear: "Tyre management",
  consistency: "Consistency",
  error_rate: "Avoiding crashes",
  wet_skill: "Wet weather",
};
const STAT: Record<string, string> = {
  titles: "championships", wins: "wins", podiums: "podiums", poles: "poles", sprint_wins: "sprint wins", starts: "race starts",
  win_rate: "win rate", podium_rate: "podium rate", pole_rate: "pole rate",
};
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

function BadgeTag({ b }: { b?: Badge }) {
  if (!b) return null;
  const what = b.basis === "rate" ? STAT[b.stat] : "";
  if (b.level === "grid") return <span className="badge-tag grid">◆ BEST {what ? `${what.toUpperCase()} ` : ""}ON THE GRID</span>;
  return <span className="badge-tag record">★ {b.level === "joint_record" ? "JOINT " : ""}ALL-TIME RECORD{what ? ` (${what.toUpperCase()})` : ""}</span>;
}

export default function Drivers() {
  const drivers = useData<DriverProfile[]>("drivers");
  const season = useData<Season>("season");
  const [params, setParams] = useSearchParams();
  if (drivers === undefined) return <Loading what="drivers" />;
  if (!drivers?.length) return <Missing text="Driver profiles appear after the next forecast run." />;

  // team order = constructors' standings, then the drivers within each team by points
  const teamRank = new Map((season?.constructors ?? []).map((c, i) => [c.constructor_id, i]));
  const pts = new Map((season?.drivers ?? []).map((d) => [d.driver_id, d.current_points]));
  const ordered = [...drivers].sort(
    (a, b) =>
      (teamRank.get(a.constructor_id ?? "") ?? 99) - (teamRank.get(b.constructor_id ?? "") ?? 99) ||
      (pts.get(b.driver_id) ?? 0) - (pts.get(a.driver_id) ?? 0),
  );
  const id = params.get("driver");
  const go = (driver: string | null) => {
    const next = new URLSearchParams(params);
    if (driver) next.set("driver", driver);
    else next.delete("driver");
    setParams(next);
    window.scrollTo({ top: 0 });
  };
  const current = ordered.find((d) => d.driver_id === id);
  // the grid and each profile slide in when opened
  return (
    <div className="page-in" key={current?.driver_id ?? "grid"}>
      {current ? <Profile d={current} all={ordered} go={go} /> : <Grid all={ordered} go={go} />}
    </div>
  );
}

// ------------------------------------------------------------------ the grid of cards

function Grid({ all, go }: { all: DriverProfile[]; go: (id: string) => void }) {
  return (
    <>
      <h1>Driver profiles</h1>
      <p className="sub">All {all.length} drivers on the grid. Pick one for their ratings, honours and career.</p>
      <div className="card-grid">
        {all.map((d) => (
          <button type="button" key={d.driver_id} className="dcard" onClick={() => go(d.driver_id)} style={{ "--team": d.team_color ?? "var(--brand)" } as CSSProperties} {...tilt()}>
            <Slot
              paths={[`drivers/${d.driver_id}-card`]}
              alt={`${d.full_name} card`}
              className="dcard-img"
              fallback={
                <span className="dcard-fallback">
                  <span className="dcard-num">{d.car_number ?? ""}</span>
                  <DriverPic id={d.driver_id} name={d.full_name} color={d.team_color} kind="head" className="dcard-head" number={d.car_number} />
                  <span className="dcard-name">
                    <small>{d.full_name.split(" ").slice(0, -1).join(" ")}</small>
                    {lastName(d.full_name)}
                  </span>
                  <span className="dcard-team">{d.team_name}</span>
                  <span className="dcard-flag"><Flag code={d.bio?.country_code} title={d.bio?.nationality} /></span>
                </span>
              }
            />
            <span className="dcard-foot">
              {d.overall != null && <span className="ovr">OVR <b>{d.overall}</b></span>}
              {d.rising && <span title={d.rising}>🌟</span>}
              {(d.honours?.titles.length ?? 0) > 0 && <span title={`${d.honours!.titles.length}× champion`}>🏆{d.honours!.titles.length > 1 ? `×${d.honours!.titles.length}` : ""}</span>}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ one driver's profile

function Profile({ d, all, go }: { d: DriverProfile; all: DriverProfile[]; go: (id: string | null) => void }) {
  const insights = useData<Insights>("insights");
  const season = useData<Season>("season");
  const race = useData<NextRace>("next_race");
  const card = insights?.drivers?.[d.driver_id];
  const i = all.findIndex((x) => x.driver_id === d.driver_id);
  const prev = all[(i - 1 + all.length) % all.length];
  const next = all[(i + 1) % all.length];
  const touch = useRef<number | null>(null);
  const standing = season?.drivers.find((x) => x.driver_id === d.driver_id);
  const pos = season ? [...season.drivers].sort((a, b) => b.current_points - a.current_points).findIndex((x) => x.driver_id === d.driver_id) + 1 : 0;
  const nextRow = race?.forecasts?.[race.latest_stage]?.find((r) => r.driver_id === d.driver_id);
  const t = d.totals;
  const badge = (stat: string) => d.badges?.find((b) => b.stat === stat);
  const rated = d.traits.filter((x) => x.rating != null);
  const career = useShowAll(d.career ?? [], 5);
  const titles = d.honours?.titles ?? [];

  return (
    <div
      onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touch.current == null) return;
        const dx = e.changedTouches[0].clientX - touch.current;
        touch.current = null;
        if (Math.abs(dx) > 70) go((dx > 0 ? prev : next).driver_id);
      }}
    >
      <div className="profile-nav">
        <button type="button" className="link-btn" onClick={() => go(null)}>← All drivers</button>
        <span>
          <button type="button" className="btn" onClick={() => go(prev.driver_id)} aria-label={`Previous: ${prev.full_name}`}>◀ {lastName(prev.full_name)}</button>{" "}
          <button type="button" className="btn" onClick={() => go(next.driver_id)} aria-label={`Next: ${next.full_name}`}>{lastName(next.full_name)} ▶</button>
        </span>
      </div>

      <div className="card hero" style={{ "--team": d.team_color ?? "var(--brand)" } as CSSProperties}>
        <div className="hero-pic">
          <DriverPic id={d.driver_id} name={d.full_name} color={d.team_color} kind="full" number={d.car_number} />
        </div>
        <div className="hero-main">
          <div className="hero-num">#{d.car_number ?? "–"}</div>
          <h1>{d.full_name}</h1>
          <p className="hero-team">
            <span className="swatch" style={{ background: d.team_color }} />
            {d.team_name} · <Flag code={d.bio?.country_code} title={d.bio?.nationality} /> {d.bio?.nationality ?? ""}
          </p>
          {d.overall != null && (
            <p className="hero-ovr">
              OVERALL <Gauge value={d.overall} label="Overall rating" /> <span className="tier">★ {d.overall_tier}</span>
              {d.rating_can_move && <span className="badge-tag move">Rookie: rating can move</span>}
            </p>
          )}
          {standing && (
            <p className="hero-line">
              <strong>{season?.season} so far:</strong> {pos ? <Pos n={pos} lead={pos === 1} /> : null} · {standing.current_points.toFixed(0)} pts · title {pct(standing.p_title)} · top 3 {pct(standing.p_top3)}
            </p>
          )}
          {nextRow && (
            <p className="hero-line"><strong>Next race:</strong> {pct(nextRow.p_win)} to win · {pct(nextRow.p_podium)} podium</p>
          )}
          <div className="sw">
            <div>
              <div className="sb-label">Strengths</div>
              {(d.strengths ?? []).map((s) => {
                const tr = d.traits.find((x) => x.trait === s);
                return <div key={s}>✓ {TRAITS[s] ?? s} <b>{tr?.rating}</b></div>;
              })}
            </div>
            <div>
              <div className="sb-label">
                Weaknesses{" "}
                {card?.summary && (
                  <InfoTip label="Scouting report" align="right">
                    <strong className="pop-head">Scouting report</strong>
                    <span className="pop-p">{card.summary}</span>
                    {card.uncertainty && <span className="pop-p"><em>{card.uncertainty}</em></span>}
                  </InfoTip>
                )}
              </div>
              {(d.weaknesses ?? []).map((s) => {
                const tr = d.traits.find((x) => x.trait === s);
                return <div key={s}>✗ {TRAITS[s] ?? s} <b>{tr?.rating}</b></div>;
              })}
            </div>
          </div>
        </div>
        {d.honours && <div className="honours">
          {titles.length ? (
            <div className="hon-top">
              <span className="hon-big">🏆 {titles.length}× World Champion</span>
              <span className="caption">{titles.join(", ")}</span>
              <BadgeTag b={badge("titles")} />
            </div>
          ) : d.honours?.best ? (
            <div className="hon-top">
              <span className="hon-big">Best finish: P{d.honours.best.position}</span>
              <span className="caption">{d.honours.best.season}</span>
            </div>
          ) : (
            <div className="hon-top"><span className="hon-big">Rookie season</span></div>
          )}
          {d.rising && <div className="rising">🌟 RISING STAR <span>{d.rising}</span></div>}
          {t && (
            <dl className="hon-stats">
              <Stat label="Wins" v={t.wins} rate={d.rates?.win_rate} badges={[badge("wins"), badge("win_rate")]} />
              <Stat label="Podiums" v={t.podiums} rate={d.rates?.podium_rate} badges={[badge("podiums"), badge("podium_rate")]} />
              <Stat label="Poles" v={t.poles} rate={d.rates?.pole_rate} badges={[badge("poles"), badge("pole_rate")]} />
              <Stat label="Sprint wins" v={t.sprint_wins} badges={[badge("sprint_wins")]} />
              <Stat label="Race starts" v={t.starts} badges={[badge("starts")]} />
              <div className="hon-row">
                <dt>Teams</dt>
                <dd>{d.teams?.length ?? 0} <span className="caption">{(d.teams ?? []).join(", ")}</span></dd>
              </div>
            </dl>
          )}
        </div>}
      </div>

      {rated.length > 0 && <>
      <h2>Ratings against the current grid</h2>
      <Reveal className="ratings" key={d.driver_id}>
        {[...rated].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).map((x, k) => (
          <div key={x.trait} className="rating-row" style={{ "--i": k } as CSSProperties}>
            <span className="r-name">{TRAITS[x.trait] ?? x.trait}</span>
            <span className="r-num">{x.rating != null ? <CountUp text={String(x.rating)} /> : null}</span>
            <span className="r-tier">{x.tier}</span>
            <span className="r-bar" aria-hidden><i style={{ width: `${(100 * ((x.rating ?? 40) - 40)) / 59}%` }} /></span>
            <span className="r-rank">
              {x.grid_rank ? `${ordinal(x.grid_rank)} of ${x.grid_size}` : ""}{" "}
              {x.rating_low != null && x.rating_high != null && (
                <InfoTip label={`${TRAITS[x.trait]}: likely range`} align="right">
                  Likely {x.rating_low}–{x.rating_high}: the model is 80% sure the rating is in this range.
                </InfoTip>
              )}
            </span>
          </div>
        ))}
      </Reveal>
      <p className="caption">
        Out of 100 against the drivers on today's grid: 75 is the grid average, the best are in
        the 90s. Ratings are the model's estimates of the driver alone, separate from the car.
      </p>
      </>}

      {career.shown.length > 0 && (
        <>
          <h2>Career</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Season</th><th>Team</th><th>Pos</th><th className="num">Points</th>
                  <th className="num">Wins</th><th className="num">Podiums</th><th className="num">Poles</th><th className="num">Starts</th>
                </tr>
              </thead>
              <tbody>
                {career.shown.map((r) => (
                  <tr key={r.season}>
                    <td>{r.season}</td>
                    <td>{r.team}</td>
                    <td>{r.position ? <Pos n={r.position} lead={r.position === 1} /> : "–"}{r.so_far ? <span className="caption"> so far</span> : null}</td>
                    <td className="num">{r.points ?? "–"}</td>
                    <td className="num">{r.wins}</td>
                    <td className="num">{r.podiums}</td>
                    <td className="num">{r.poles}</td>
                    <td className="num">{r.starts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {career.button}
        </>
      )}

      {d.constructor_id && <TeamPic id={d.constructor_id} name={d.team_name} kind="car" className="team-car" />}
    </div>
  );
}

function Stat({ label, v, rate, badges }: { label: string; v: number; rate?: number | null; badges: (Badge | undefined)[] }) {
  const record = badges.some((b) => b && b.level !== "grid");
  return (
    <div className={`hon-row${record ? " is-record" : ""}`}>
      <dt>{label}</dt>
      <dd>
        <b>{v}</b>
        {rate != null && v > 0 ? <span className="caption"> · {Math.round(100 * rate)}% of starts</span> : null}
        {badges.filter(Boolean).map((b, k) => <BadgeTag key={k} b={b} />)}
      </dd>
    </div>
  );
}
