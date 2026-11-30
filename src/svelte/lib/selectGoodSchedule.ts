import type { ScheduleInfo } from "../../types";

/** Prefer above-average candidates, but still explore a tied population. */
export function selectGoodSchedule(
  schedules: ScheduleInfo[],
  random: () => number = Math.random
): ScheduleInfo | undefined {
  if (schedules.length === 0) return undefined;
  const average = schedules.reduce((sum, schedule) => sum + schedule.score, 0) / schedules.length;
  const aboveAverage = schedules.filter((schedule) => schedule.score > average);
  const candidates = aboveAverage.length ? aboveAverage : schedules;
  return candidates[Math.floor(random() * candidates.length)];
}
