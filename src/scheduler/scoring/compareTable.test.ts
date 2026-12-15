import { describe, it, expect } from "vitest";
import {
  buildCompareTables,
  readOverviewMadeBy,
  readRosterSchedules,
  sameSchedule,
  scoreColor,
  describeDifference,
  shortActivity,
  shortName,
  summarizeSchedule,
} from "./compareTable";
import type { Activity, ScoringOptions, StudentPreferences } from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";

const acts: Activity[] = [
  { activity: "Hut", capacity: 3 },
  { activity: "Pottery", capacity: 3 },
  { activity: "Library", capacity: 10 },
];
const ranked: StudentPreferences[] = [
  {
    identifier: "Doe, Ann",
    activity: [
      { activity: "Hut", weight: 10, rank: 1 },
      { activity: "Pottery", weight: 5, rank: 2 },
      { activity: "Library", weight: -20 },
    ],
    peer: [{ peer: "Roe, Bo", weight: 5 }],
  },
  {
    identifier: "Roe, Bo",
    activity: [
      { activity: "Pottery", weight: 10, rank: 1 },
      { activity: "Hut", weight: 5, rank: 2 },
      { activity: "Library", weight: -20 },
    ],
    peer: [
      { peer: "Moe, Cy", weight: 2 },
      { peer: "Doe, Ann", weight: 5 },
    ],
  },
  {
    identifier: "Moe, Cy",
    activity: [{ activity: "Hut", weight: 10, rank: 1 }],
    peer: [{ peer: "Doe, Ann", weight: 3 }],
  },
];
// The scorer's prefs don't carry rank.
const prefs = ranked.map((p) => ({
  ...p,
  activity: p.activity.map(({ activity, weight }) => ({ activity, weight })),
}));
const scoring: ScoringOptions = {
  ...DEFAULT_SCORING_OPTIONS,
  lowScoreThreshold: 2,
  lowScorePenalty: 100,
};

describe("buildCompareTables", () => {
  const A = {
    label: "#1",
    alg: "solver",
    schedule: [
      { student: "Doe, Ann", activity: "Hut" },
      { student: "Roe, Bo", activity: "Hut" },
      { student: "Moe, Cy", activity: "Hut" },
    ],
  };
  const B = {
    label: "#2",
    schedule: [
      { student: "Doe, Ann", activity: "Hut" },
      { student: "Roe, Bo", activity: "Pottery" },
      { student: "Moe, Cy", activity: "Library" },
    ],
  };
  const t = buildCompareTables([A, B], prefs, ranked, acts, scoring);
  const R = t.rosters;
  const rows = R.values.slice(1);
  const find = (name: string) => rows.find((r) => r[0] === name)!;

  it("rosters: one header row, then students who move first", () => {
    expect(R.values[0].slice(0, 5)).toEqual([
      "Student",
      "Moves?",
      `#1 (${t.overview.values[1][2]}) Activity`,
      `#1 (${t.overview.values[1][2]}) Score`,
      `#1 (${t.overview.values[1][2]}) Why`,
    ]);
    expect(rows.map((r) => r[0])).toEqual(["Moe, Cy", "Roe, Bo", "Doe, Ann"]);
    expect(t.differingCount).toBe(2);
    expect(find("Roe, Bo")[1]).toBe("yes");
    expect(R.bold.length).toBe(2); // Bo and Cy in #2
    expect(R.headerNotes![2]).toContain("Total");
  });

  it("rosters: activity cells shaded by score", () => {
    const cyRow = R.values.findIndex((r) => r[0] === "Moe, Cy");
    expect(R.backgrounds[cyRow][5]).toBe("#f4c7c3"); // −100 in #2: red
    const annRow = R.values.findIndex((r) => r[0] === "Doe, Ann");
    expect(R.backgrounds[annRow][2]).toMatch(/^#[0-9a-f]{6}$/);
    expect(R.backgrounds[annRow][3]).toBeNull(); // only the activity cell
    expect(scoreColor(100, 100, 2)).toBe("#b7e1cd");
    expect(scoreColor(0.5, 100, 2)).toBe("#f4c7c3");
  });

  it("explains each score so the parts add up", () => {
    expect(find("Roe, Bo")[3]).toBe(11);
    expect(find("Roe, Bo")[4]).toBe(
      "2nd choice +5 · with Cy M. (#1) +1 · with Ann D. (#2, mutual) +5",
    );
    expect(find("Moe, Cy")[6]).toBe(-100);
    expect(find("Moe, Cy")[7]).toBe("not a choice · no friends · below 2 −100");
    for (const r of rows) {
      for (const c of [2, 5]) {
        const parts = String(r[c + 2]).match(/[+−]\d+(\.\d+)?/g) ?? [];
        const sum = parts.reduce((s, p) => s + Number(p.replace("−", "-")), 0);
        expect(sum, `${r[0]} col ${c}`).toBeCloseTo(Number(r[c + 1]), 6);
      }
    }
  });

  it("mentions one-way requests without counting them", () => {
    expect(find("Moe, Cy")[4]).toContain("wanted by Bo R. (their #1)");
    expect(find("Doe, Ann")[4]).toContain("wanted by Cy M. (their #1)");
    expect(find("Doe, Ann")[4]).not.toContain("wanted by Bo R.");
  });

  it("overview: one column per schedule with sizes and changes marked", () => {
    const O = t.overview;
    const label = (s: string) => O.values.findIndex((r) => r[0] === s);
    expect(O.values[0].slice(0, 2)).toEqual(["Measure", "Limits"]);
    expect(String(O.values[0][2])).toMatch(/^#1 \(\d+\)$/);
    expect(O.values[label("Got 1st choice")].slice(2)).toEqual([2, 2]);
    expect(O.values[label("Students placed differently than #1")].slice(2)).toEqual([0, 2]);
    const pot = label("Pottery");
    expect(O.values[pot].slice(1)).toEqual(["up to 3", 0, 1]);
    expect(O.backgrounds[pot][2]).toBe("#d9d9d9"); // closed
    expect(O.backgrounds[pot][3]).toBe("#fff2cc"); // changed vs #1
  });

  it("reads the written schedules back from the sheets", () => {
    const madeBy = readOverviewMadeBy(t.overview.values);
    expect(madeBy.get("#1")).toBe("solver");
    // Sorting the sheet by any column must not matter.
    const sorted = [R.values[0], ...R.values.slice(1).reverse()];
    const back = readRosterSchedules(sorted, madeBy);
    expect(back.map((b) => b.label)).toEqual(["#1", "#2"]);
    expect(back[0].alg).toBe("solver");
    expect(sameSchedule(back[0].schedule, A.schedule)).toBe(true);
    expect(sameSchedule(back[1].schedule, B.schedule)).toBe(true);
    expect(sameSchedule(back[0].schedule, B.schedule)).toBe(false);
  });

  it("shortens Last, First names", () => {
    expect(shortName("Doe, Ann")).toBe("Ann D.");
    expect(shortName("Plain Name")).toBe("Plain Name");
  });
});

describe("describeDifference", () => {
  it("says what changed in one line", () => {
    const A = [
      { student: "Doe, Ann", activity: "Hut" },
      { student: "Roe, Bo", activity: "Hut" },
      { student: "Moe, Cy", activity: "Hut" },
    ];
    const B = [
      { student: "Doe, Ann", activity: "Hut" },
      { student: "Roe, Bo", activity: "Pottery" },
      { student: "Moe, Cy", activity: "Library" },
    ];
    const a = summarizeSchedule(A, ranked, acts, scoring);
    const b = summarizeSchedule(B, ranked, acts, scoring);
    const line = describeDifference(a, b, acts);
    expect(line).toMatch(/^[−+±]/);
    expect(line).toContain("2 move");
    expect(line).toContain("Hut 3→1");
    expect(line).toContain("Pottery opens (1)");
    expect(line).toContain("Library opens (1)");
    expect(describeDifference(a, a, acts)).toBe("±0 · 0 move");
  });
  it("shortens activity names", () => {
    expect(shortActivity("Hidden Philadelphia (Philadelphia, PA)")).toBe("Hidden Philadelphia");
    expect(shortActivity("Adulting: Car, Home, and Finance Maintenance")).toBe("Adulting");
  });
});

