// @vitest-environment node
import { describe, expect, it } from "vitest";
import { locksAt, modelPick, nameProblem, raceKey, score, validPick } from "./game_rules";

describe("beat the model: rules", () => {
  it("scores 3 for the right place, 1 for a podium finisher in the wrong place", () => {
    expect(score(["a", "b", "c"], ["a", "b", "c"])).toBe(9);
    expect(score(["b", "a", "c"], ["a", "b", "c"])).toBe(5);
    expect(score(["x", "y", "a"], ["a", "b", "c"])).toBe(1);
    expect(score(["x", "y", "z"], ["a", "b", "c"])).toBe(0);
  });
  it("the model picks its three highest win chances, in order", () => {
    const rows = [{ driver_id: "a", p_win: 0.1 }, { driver_id: "b", p_win: 0.4 }, { driver_id: "c", p_win: 0.3 }, { driver_id: "d", p_win: 0.2 }];
    expect(modelPick(rows)).toEqual(["b", "c", "d"]);
    expect(modelPick(rows.slice(0, 2))).toBeNull();
  });
  it("a pick is three different drivers from this race", () => {
    const ds = new Set(["a", "b", "c", "d"]);
    expect(validPick(["a", "b", "c"], ds)).toBe(true);
    expect(validPick(["a", "a", "c"], ds)).toBe(false);
    expect(validPick(["a", "b", "z"], ds)).toBe(false);
    expect(validPick(["a", "b"], ds)).toBe(false);
  });
  it("nicknames: length, characters, reserved and rude names", () => {
    expect(nameProblem("Max Fan 33")).toBeNull();
    expect(nameProblem("ab")).toMatch("3 to 20");
    expect(nameProblem("<script>")).toMatch("letters");
    expect(nameProblem("Pitwall AI")).toMatch("reserved");
    expect(nameProblem("sh1t driver")).toMatch("another");
  });
  it("picks lock at the race start (noon UTC if unknown)", () => {
    expect(locksAt({ race_start_utc: "2026-12-06T13:00:00.000Z", race_date: "2026-12-06" }).toISOString()).toBe("2026-12-06T13:00:00.000Z");
    expect(locksAt({ race_start_utc: null, race_date: "2026-12-06" }).toISOString()).toBe("2026-12-06T12:00:00.000Z");
    expect(raceKey(2026, 3)).toBe("2026-03");
  });
});
