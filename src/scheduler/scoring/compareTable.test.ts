import { describe, it, expect } from "vitest";
import {
  buildCompareTable,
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

describe("buildCompareTable", () => {
  const A = {
    label: "A",
    schedule: [
      { student: "Doe, Ann", activity: "Hut" },
      { student: "Roe, Bo", activity: "Hut" },
      { student: "Moe, Cy", activity: "Hut" },
    ],
  };
  const B = {
    label: "B",
    schedule: [
      { student: "Doe, Ann", activity: "Hut" },
      { student: "Roe, Bo", activity: "Pottery" },
      { student: "Moe, Cy", activity: "Library" },
    ],
  };
  const t = buildCompareTable([A, B], prefs, ranked, acts, scoring);
  const rows = t.values.slice(t.studentHeaderRow + 1);
  const find = (name: string) => rows.find((r) => r[0] === name)!;

  it("puts students who move first and marks changed cells", () => {
    expect(rows.map((r) => r[0])).toEqual(["Moe, Cy", "Roe, Bo", "Doe, Ann"]);
    expect(t.differingCount).toBe(2);
    expect(find("Roe, Bo")[1]).toBe("yes");
    const studentChanges = t.changed.filter(([r]) => r > t.studentHeaderRow);
    expect(studentChanges.length).toBe(2);
  });

  it("explains each score so the parts add up", () => {
    // Bo in A: Hut is his 2nd choice (+5), with Cy (#1, not mutual, 2*0.5)
    // and Ann (#2, mutual, 5).
    expect(find("Roe, Bo")[3]).toBe(11);
    expect(find("Roe, Bo")[4]).toBe(
      "2nd choice +5 · with Cy M. (#1) +1 · with Ann D. (#2, mutual) +5",
    );
    // Cy in B: Library isn't on his form at all; no friends; low score.
    expect(find("Moe, Cy")[6]).toBe(-100);
    expect(find("Moe, Cy")[7]).toBe("not a choice · no friends · below 2 −100");
    // Every "Why" adds up to its score.
    for (const r of rows) {
      for (const c of [2, 5]) {
        const parts = String(r[c + 2]).match(/[+−]\d+(\.\d+)?/g) ?? [];
        const sum = parts.reduce((s, p) => s + Number(p.replace("−", "-")), 0);
        expect(sum, `${r[0]} col ${c}`).toBeCloseTo(Number(r[c + 1]), 6);
      }
    }
  });

  it("mentions one-way requests without counting them", () => {
    // In A, Bo listed Cy (#1) but Cy didn't list Bo; Cy listed Ann (#1),
    // who didn't list Cy.
    expect(find("Moe, Cy")[4]).toContain("wanted by Bo R. (their #1)");
    expect(find("Doe, Ann")[4]).toContain("wanted by Cy M. (their #1)");
    expect(find("Doe, Ann")[4]).not.toContain("wanted by Bo R."); // mutual, shown as "with"
  });

  it("summarizes choices and activity sizes", () => {
    const label = (s: string) => t.values.find((r) => r[0] === s)!;
    expect(label("Got 1st choice")[2]).toBe(2); // Ann, Cy in A
    expect(label("Got 1st choice")[5]).toBe(2); // Ann, Bo in B
    expect(label("Size: Pottery")[2]).toBe("closed");
    expect(label("Size: Pottery")[5]).toBe("1 / 3");
    expect(label("Schedule")[3]).toBeTypeOf("number");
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

