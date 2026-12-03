import { AiCard, Loading, Missing, Pct, Team } from "../components";
import { type Insights, type Season, useData } from "../data";
import { useShowAll } from "../hub";

/** One championship (drivers or constructors): title odds, top 10 first. */
export default function Championship({ kind }: { kind: "drivers" | "constructors" }) {
  const season = useData<Season>("season");
  const insights = useData<Insights>("insights");
  const rows = !season
    ? []
    : kind === "drivers"
      ? season.drivers.map((d) => ({ ...d, name: d.full_name, id: d.driver_id }))
      : season.constructors.map((c) => ({ ...c, name: c.team_name ?? c.constructor_id, id: c.constructor_id }));
  const { shown, button } = useShowAll(rows, 10);
  if (season === undefined) return <Loading what="championship" />;
  if (!season) return <Missing text="No championship forecast published yet." />;
  const left = season.remaining_events ?? [];

  return (
    <>
      <h1>{season.season} {kind === "drivers" ? "drivers'" : "constructors'"} championship</h1>
      <p className="sub">
        {left.length
          ? `Today's standings plus ${left.length} remaining race weekend${left.length > 1 ? "s" : ""}, each simulated lap by lap (sprints included).`
          : "The season is complete."}
      </p>
      <AiCard t={insights?.title?.[kind]} small />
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
                <td>{kind === "drivers" ? r.name : <Team name={r.name} color={r.team_color} />}</td>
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
      {button}
      <p className="caption">
        Each simulated season keeps one set of "how wrong are our estimates" for every car and
        driver for all remaining races, so a car that is secretly faster stays faster all season.
        That keeps the title odds from being overconfident.
      </p>
    </>
  );
}
