import { afterEach, describe, expect, it, vi } from "vitest";
import { generate, generateSchedulesFromHeuristics } from "./generator";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import type { Activity, StudentPreferences } from "../../types";

afterEach(() => vi.restoreAllMocks());

describe("starter generation", () => {
  const activities: Activity[] = [{ activity: "A", capacity: 1 }, { activity: "B", capacity: 1 }];

  it("polishes small starters against the full objective, including low-score penalties", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const prefs: StudentPreferences[] = [
      { identifier: "first", activity: [{ activity: "B", weight: 20 }, { activity: "A", weight: 30 }], peer: [] },
      { identifier: "second", activity: [{ activity: "A", weight: 10 }, { activity: "B", weight: -30 }], peer: [] },
    ];
    const snapshot = JSON.stringify(prefs);
    const generated = [...generate(prefs, activities, 1, ["Activity First"], {
      ...DEFAULT_SCORING_OPTIONS, lowScoreThreshold: 10, lowScorePenalty: 1000,
    })];
    expect(generated).toHaveLength(1);
    expect(generated[0].score).toBe(30);
    expect(generated[0].schedule).toEqual([
      { student: "first", activity: "B" },
      { student: "second", activity: "A" },
    ]);
    expect(generated[0].invalid).toBeNull();
    expect(JSON.stringify(prefs)).toBe(snapshot);
  });

  it("honors a zero-round request instead of hardcoding ten rounds", () => {
    expect(generateSchedulesFromHeuristics(0, [], activities)).toEqual([]);
  });
});
