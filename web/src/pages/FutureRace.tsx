// A coming race after the next one: its early forecast (as things stand today).
import { useNavigate } from "react-router-dom";
import { BarChart, Loading, Pct, Team, pct } from "../components";
import { type DriverProfile, type Future, type Tracks, useData } from "../data";
import { raceDay, useCalendar } from "../racepick";
import { InfoTip, Podium, type PodiumEntry, TrackOutline } from "../ui";

export default function FutureRace({ k, onPick }: { k: string; onPick: () => void }) {
  const cal = useCalendar();
  const future = useData<Future>("future");
  const tracks = useData<Tracks>("tracks");
  const profiles = useData<DriverProfile[]>("drivers");
  const navigate = useNavigate();
  if (cal === undefined) return <Loading />;
  const r = cal.find((x) => x.key === k);
  const back = (
    <div className="race-switch">
      <button type="button" className="btn" onClick={() => navigate("/")}>← The next race</button>
      <button type="button" className="btn globe-btn" onClick={onPick}>🌍 Pick another race</button>
    </div>
  );
  if (!r || !r.forecast?.length) {
    return (
      <>
        <p className="notice">There's no early forecast for this race yet. It appears after the next daily forecast run.</p>
        {back}
      </>
    );
  }

  const rows = [...r.forecast].sort((a, b) => b.p_win - a.p_win);
  const outline = tracks?.outlines?.[r.circuit_id];
  const days = Math.round((Date.parse(`${r.race_date}T12:00:00Z`) - Date.now()) / 864e5);
  const number = (id: string) => profiles?.find((p) => p.driver_id === id)?.car_number ?? null;
  const openDriver = (id: string) => navigate(`/season?view=drivers&driver=${id}`);
  const sims = future?.sims ? future.sims.toLocaleString() : "thousands of";
  const podium: (PodiumEntry | null)[] = [0, 1, 2].map((i) => {
    const d = rows[i];
    return d
      ? { id: d.driver_id, name: d.full_name, team: d.team_name, color: d.team_color, number: number(d.driver_id), big: pct(d.p_win), bigLabel: "to win", small: `podium ${pct(d.p_podium)}` }
      : null;
  });

  return (
    <>
      <div className="card race-head">
        <div>
          <span className="early-tag">Early forecast</span>
          <h1>{r.event_name}</h1>
          <p className="sub">
            <strong>{r.season} round {r.round}</strong> · {r.circuit_name ?? r.circuit_id}
            {r.country ? `, ${r.country}` : ""} · race day <strong>{raceDay(r.race_date, true)}</strong>
            {r.is_sprint ? " · sprint weekend" : ""}
          </p>
          <p className="early-note">
            {days > 1 ? `${days} days away. ` : ""}This is how the race looks as things stand today: the current line-ups,
            the cars' latest order and how often it rains here. No practice or qualifying yet, so expect it to change.
            It sharpens when this becomes the next race.
            <InfoTip label="About early forecasts" align="left">
              Each coming race is simulated {sims} times before its weekend, from today's data. Before a new season
              has raced, the cars' order is last season's, with much wider uncertainty: teams change a lot over a
              winter. Driver line-ups are the latest known.
            </InfoTip>
          </p>
          {back}
        </div>
        {outline && (
          <div className="track-box">
            <TrackOutline outline={outline} label={`${r.circuit_name ?? r.circuit_id} layout`} />
            <p className="caption">{(outline.length_m / 1000).toFixed(2)} km</p>
          </div>
        )}
      </div>

      <Podium entries={podium} onPick={openDriver} label="The three highest win chances" />
      <p className="caption" style={{ textAlign: "center" }}>The three highest chances to win, as things stand today.</p>

      <h2>Chance to win</h2>
      <BarChart
        label="Chance to win"
        rows={rows.slice(0, 10).map((d) => ({
          key: d.driver_id,
          name: <>{d.full_name}<small>{d.team_name}</small></>,
          value: d.p_win,
          text: pct(d.p_win, 1),
          tip: `${d.full_name}: win ${pct(d.p_win, 1)}, podium ${pct(d.p_podium, 1)}`,
        }))}
      />

      <details className="fold">
        <summary>Every driver: podium, points, retirement</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Driver</th>
                <th>Team</th>
                <th className="num">Win</th>
                <th className="num" title="Chance of finishing in the top 3">Podium</th>
                <th className="num" title="Chance of finishing in the top 10">Points</th>
                <th className="num" title="Chance of not finishing">Retire</th>
                <th className="num" title="Average finishing position when the driver finishes">Avg. finish</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.driver_id}>
                  <td>{d.full_name}</td>
                  <td><Team name={d.team_name} color={d.team_color} /></td>
                  <td className="num"><Pct v={d.p_win} /></td>
                  <td className="num"><Pct v={d.p_podium} /></td>
                  <td className="num"><Pct v={d.p_points} /></td>
                  <td className="num"><Pct v={d.p_dnf} /></td>
                  <td className="num">{d.expected_position?.toFixed(1) ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
