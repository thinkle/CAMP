import { describe, it, expect, beforeAll } from "vitest";
import highsLoader, { type Highs } from "highs";
import type { Activity, Schedule, ScoringOptions, StudentPreferences } from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import { scoreScheduleWithBreakdown, validateSchedule } from "../scoring/scoreSchedule";
import { solveBest } from "./solveBest";
import { buildModel } from "./buildModel";

let highs: Highs;
beforeAll(async () => {
  highs = await highsLoader();
});

// Small deterministic random generator
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const exactScore = (
  schedule: Schedule,
  prefs: StudentPreferences[],
  acts: Activity[],
  opts: ScoringOptions,
) => {
  // Unfloored total so we can compare with the solver objective exactly.
  const { perStudentScores, closedActivityCount } = scoreScheduleWithBreakdown(
    schedule,
    prefs,
    opts,
    acts,
  );
  let t = 0;
  for (const v of perStudentScores.values()) t += v;
  return t - (closedActivityCount || 0) * (opts.closedActivityPenalty || 0);
};

const bruteForce = (prefs: StudentPreferences[], acts: Activity[], opts: ScoringOptions) => {
  const n = prefs.length;
  const k = acts.length;
  let best = -Infinity;
  const a = new Array(n).fill(0);
  for (let i = 0; i < k ** n; i++) {
    let r = i;
    for (let s = 0; s < n; s++) {
      a[s] = r % k;
      r = Math.floor(r / k);
    }
    const schedule = prefs.map((p, s) => ({ student: p.identifier, activity: acts[a[s]].activity }));
    if (validateSchedule(schedule, acts)) continue;
    best = Math.max(best, exactScore(schedule, prefs, acts, opts));
  }
  return best;
};

const randomCamp = (seed: number) => {
  const r = rng(seed);
  const n = 5 + Math.floor(r() * 3); // 5-7 students
  const k = 3;
  const names = Array.from({ length: n }, (_, i) => `S${i}`);
  const acts: Activity[] = Array.from({ length: k }, (_, i) => ({
    activity: `A${i}`,
    capacity: 2 + Math.floor(r() * 3),
    minSize: r() < 0.5 ? 2 + Math.floor(r() * 2) : 0,
  }));
  const prefs: StudentPreferences[] = names.map((name) => ({
    identifier: name,
    activity: acts
      .filter(() => r() < 0.8)
      .map((act) => ({ activity: act.activity, weight: Math.round(r() * 12 - 3) })),
    peer: names
      .filter((q) => q !== name && r() < 0.3)
      .map((q) => ({ peer: q, weight: Math.round(r() * 8 - 1) })),
  }));
  if (r() < 0.2) prefs[0].peer.push({ peer: prefs[0].identifier, weight: 4 }); // lists self
  const opts: ScoringOptions = {
    ...DEFAULT_SCORING_OPTIONS,
    noActivityPenalty: r() < 0.5 ? 3 : 0,
    noPeerPenalty: r() < 0.5 ? 2 : 0,
    lowScoreThreshold: r() < 0.6 ? 3 : 0,
    lowScorePenalty: 7,
    closedActivityPenalty: r() < 0.5 ? 5 : 0,
  };
  return { prefs, acts, opts };
};

describe("solveBest", () => {
  it("matches brute force on small random camps", () => {
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { prefs, acts, opts } = randomCamp(seed);
      const truth = bruteForce(prefs, acts, opts);
      const res = solveBest(highs, prefs, acts, opts, { forbidBelow: -Infinity });
      if (truth === -Infinity) {
        expect(res.status, `seed ${seed}`).toBe("infeasible");
        continue;
      }
      expect(res.status, `seed ${seed}`).toBe("optimal");
      expect(validateSchedule(res.schedule!, acts), `seed ${seed}`).toBeNull();
      const got = exactScore(res.schedule!, prefs, acts, opts);
      expect(got, `seed ${seed} schedule score`).toBeCloseTo(truth, 6);
      expect(res.objective!, `seed ${seed} objective`).toBeCloseTo(truth, 6);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("warm start encodes a schedule to its own score", () => {
    for (let seed = 50; seed < 60; seed++) {
      const { prefs, acts, opts } = randomCamp(seed);
      const built = buildModel(prefs, acts, opts);
      const schedule = prefs.map((p, i) => ({
        student: p.identifier,
        activity: acts[i % acts.length].activity,
      }));
      if (validateSchedule(schedule, acts)) continue;
      const v = built.encode(schedule)!;
      expect(v).not.toBeNull();
      let obj = built.model.offset;
      for (let c = 0; c < v.length; c++) obj += built.model.colCost[c] * v[c];
      expect(obj, `seed ${seed}`).toBeCloseTo(exactScore(schedule, prefs, acts, opts), 6);
    }
  });

  it("respects forced open / closed activities", () => {
    const acts: Activity[] = [
      { activity: "Hut", capacity: 4 },
      { activity: "Iceland", capacity: 4, minSize: 2 },
    ];
    const prefs: StudentPreferences[] = ["a", "b", "c"].map((id) => ({
      identifier: id,
      activity: [
        { activity: "Hut", weight: 10 },
        { activity: "Iceland", weight: 1 },
      ],
      peer: [],
    }));
    const open = solveBest(highs, prefs, acts, DEFAULT_SCORING_OPTIONS, { forceOpen: ["Iceland"] });
    expect(open.schedule!.filter((r) => r.activity === "Iceland").length).toBe(2);
    const closed = solveBest(highs, prefs, acts, DEFAULT_SCORING_OPTIONS, {
      forceClosed: ["Hut"],
    });
    expect(closed.schedule!.every((r) => r.activity === "Iceland")).toBe(true);
  });
});
