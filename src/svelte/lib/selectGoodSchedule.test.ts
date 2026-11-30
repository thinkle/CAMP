import { describe, expect, it } from "vitest";
import type { ScheduleInfo } from "../../types";
import { selectGoodSchedule } from "./selectGoodSchedule";

const candidate = (id: string, score: number): ScheduleInfo => ({
  id, score, schedule: [], alg: "test", generation: 0, invalid: null,
});

describe("selectGoodSchedule", () => {
  it("selects a candidate when all schedules tie instead of doing nothing", () => {
    const schedules = [candidate("a", -1000), candidate("b", -1000)];
    expect(selectGoodSchedule(schedules, () => 0.75)).toBe(schedules[1]);
    expect(selectGoodSchedule([schedules[0]])).toBe(schedules[0]);
  });

  it("retains the preference for above-average schedules", () => {
    const schedules = [candidate("low", -10), candidate("high", 20)];
    expect(selectGoodSchedule(schedules, () => 0)).toBe(schedules[1]);
  });

  it("has no candidate for an empty population", () => {
    expect(selectGoodSchedule([])).toBeUndefined();
  });
});
