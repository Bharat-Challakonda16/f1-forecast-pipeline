import { AiCard, Loading, Missing, Pct, Team } from "../components";
import { type Insights, type Season, useData } from "../data";

export default function Championship() {
  const season = useData<Season>("season");
  const insights = useData<Insights>("insights");
  if (season === undefined) return <Loading what="championship" />;
  if (!season) return <Missing text="No championship forecast published yet." />;
  const left = season.remaining_events ?? [];

  const tables = [
    { key: "drivers", label: "Drivers", rows: season.drivers.map((d) => ({ ...d, name: d.full_name, id: d.driver_id })) },
    { key: "constructors", label: "Constructors", rows: season.constructors.map((c) => ({ ...c, name: c.team_name ?? c.constructor_id, id: c.constructor_id })) },
  ];

  return (
    <>
      <h1>{season.season} championship</h1>
      <p className="sub">
        {left.length
          ? `From today's standings plus ${left.length} remaining race weekend${left.length > 1 ? "s" : ""}, each simulated lap by lap (sprints included).`
          : "The season is complete."}
      </p>
      {tables.map((t) => (
        <section key={t.key}>
          <h2>{t.label}</h2>
          <AiCard t={insights?.title?.[t.key]} small />
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t.key === "drivers" ? "Driver" : "Team"}</th>
                  <th className="num">Points now</th>
                  <th className="num" title="Average final points over the simulations">Expected final</th>
                  <th className="num" title="90% of simulated seasons end inside this range">Likely range</th>
                  <th className="num">Title</th>
                  <th className="num">Top 3</th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {t.key === "drivers" ? r.name : <Team name={r.name} color={r.team_color} />}
                    </td>
                    <td className="num">{r.current_points.toFixed(0)}</td>
                    <td className="num">{r.expected_points.toFixed(0)}</td>
                    <td className="num">
                      {r.points_p05.toFixed(0)}–{r.points_p95.toFixed(0)}
                    </td>
                    <td className="num"><Pct v={r.p_title} /></td>
                    <td className="num"><Pct v={r.p_top3} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <p className="caption">
        Each simulated season draws one set of "how wrong are our estimates" for every car and
        driver and keeps it for all remaining races, so a car that is secretly faster stays
        faster all season. That keeps the title odds from being overconfident.
      </p>
    </>
  );
}
