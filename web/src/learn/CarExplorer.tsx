import { useState } from "react";
import { Depth } from "./common";
import CarView, { LiveryPicker } from "./CarView";
import { ERAS, PARTS, SPECS } from "./car3d/content";
import type { Era, PartId } from "./car3d/parts";

/** The three cars in 3D: switch eras, take the car apart, tap a part to learn about it. */
export default function CarExplorer() {
  const [era, setEra] = useState<Era>("2022");
  const [part, setPart] = useState<PartId | null>(null);
  const [apart, setApart] = useState(false);
  const [compare, setCompare] = useState(false);
  const pickEra = (e: Era) => setEra(e);

  const info = PARTS.find((p) => p.id === part);
  const eraInfo = ERAS.find((e) => e.id === era)!;

  return (
    <div className="car3d">
      <div className="car3d-bar">
        <div className="era-tabs" role="tablist" aria-label="Car era" style={{ ["--i" as string]: ERAS.findIndex((e) => e.id === era) }}>
          <span className="era-glow" aria-hidden />
          {ERAS.map((e) => (
            <button key={e.id} role="tab" aria-selected={e.id === era} onClick={() => pickEra(e.id)}>
              <b>{e.label}</b><small>{e.tag}</small>
            </button>
          ))}
        </div>
        <div className="car3d-actions">
          <button className={`bp-toggle${apart ? " on" : ""}`} aria-pressed={apart} onClick={() => setApart(!apart)}>
            {apart ? "Put it back together" : "Take it apart"}
          </button>
          <button className={`bp-toggle${compare ? " on" : ""}`} aria-pressed={compare} onClick={() => setCompare(!compare)}>
            Compare eras
          </button>
        </div>
      </div>

      <div className="car3d-main">
        <div className="car3d-stage">
          <CarView era={era} part={part} apart={apart} onPick={setPart} fx={{ spin: true }}
            label={`3D model of a ${eraInfo.label} F1 car. Drag to turn it, tap a part to learn about it.`} />
          <div className="stage-tools"><LiveryPicker /></div>
          <p className="car3d-hint">Drag to spin · scroll to zoom · tap a part</p>
        </div>

        <aside className="car3d-panel" aria-live="polite">
          {info ? (
            <div key={info.id + era} className="car3d-part">
              <button className="lesson-back" onClick={() => setPart(null)}>← All parts</button>
              <p className="step-kicker">{eraInfo.label} car</p>
              <h3>{info.name}</h3>
              <p className="car3d-short">{info.short}</p>
              <Depth {...info.basics} />
              <div className="era-notes">
                {ERAS.map((e) => (
                  <button key={e.id} className={`era-note${e.id === era ? " on" : ""}`} onClick={() => pickEra(e.id)}>
                    <b>{e.label}</b>
                    <span>{info.era[e.id]}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="car3d-part">
              <p className="step-kicker">{eraInfo.label} · {eraInfo.tag}</p>
              <h3>Tap any part of the car</h3>
              <p className="car3d-short">Or pick one here. It comes out of the car and glows while it's explained.</p>
              <div className="part-chips">
                {PARTS.map((p) => (
                  <button key={p.id} className="part-chip" onClick={() => setPart(p.id)}>
                    <b>{p.name}</b><small>{p.short}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {compare && (
        <div className="spec-table" role="region" aria-label="The three eras compared">
          <table>
            <thead>
              <tr><th />{ERAS.map((e) => <th key={e.id} className={e.id === era ? "on" : ""}>{e.label}</th>)}</tr>
            </thead>
            <tbody>
              {SPECS.map((s) => (
                <tr key={s.label}>
                  <th scope="row">{s.label}</th>
                  {ERAS.map((e) => <td key={e.id} className={e.id === era ? "on" : ""}>{s.values[e.id]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
