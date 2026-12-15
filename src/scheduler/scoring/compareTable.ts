import type {
  Activity,
  Schedule,
  ScoringOptions,
  StudentPreferences,
} from "../../types";
import { scoreScheduleWithBreakdown } from "./scoreSchedule";

/*
 * Side-by-side comparison of several schedules, for writing to a sheet.
 *
 * For each student and schedule: where they go, their score, and a short
 * "why" that spells out the score the way scoreScheduleWithBreakdown adds it
 * up ("1st choice +10 · with Sam K. (#1, mutual) +5"). Students whose
 * placement differs between schedules come first. A summary block on top
 * counts choices met and shows each activity's size.
 */

export type CompareInput = { label: string; alg?: string; schedule: Schedule };

export type CompareTable = {
  /** Rectangular grid of cell values. */
  values: (string | number)[][];
  /** Cells (row, col, 0-based) whose value differs from the first schedule. */
  changed: [number, number][];
  /** Row index of the student header row (students follow it). */
  studentHeaderRow: number;
  /** Number of columns per schedule block, and where the first block starts. */
  blockWidth: number;
  firstBlockCol: number;
  /** Students whose placement differs between schedules. */
  differingCount: number;
};

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const fmt = (n: number) => {
  const r = Math.round(n * 100) / 100;
  return r > 0 ? `+${r}` : r < 0 ? `−${-r}` : "0";
};

/** "Last, First" -> "First L."; anything else unchanged. */
export const shortName = (name: string) => {
  const m = name.match(/^([^,]+),\s*(.+)$/);
  if (!m) return name;
  return `${m[2].trim()} ${m[1].trim()[0]}.`;
};

export type StudentExplanation = {
  activity: string;
  rank?: number; // form rank of the assigned activity, if they listed it
  friends: number; // requested peers in the same activity
  filledForm: boolean; // listed any activity choices of their own
  why: string;
};

/**
 * Explain each student's score in one schedule.
 * `prefs` are the prefs the scorer uses; `ranks` maps student -> activity ->
 * form rank (from the unnormalized prefs, which keep `rank`).
 */
export const explainSchedule = (
  schedule: Schedule,
  prefs: StudentPreferences[],
  scoring: ScoringOptions,
  ranks: Map<string, Map<string, number>>,
): Map<string, StudentExplanation> => {
  const byName = new Map(prefs.map((p) => [p.identifier, p]));
  const where = new Map<string, string>();
  for (const { student, activity } of schedule) {
    if (!where.has(student)) where.set(student, activity);
  }
  // Who asked for whom: peer -> [{ who asked, their list position }]
  const askedBy = new Map<string, { by: string; rank: number }[]>();
  for (const p of prefs) {
    p.peer.forEach((pp, i) => {
      if (pp.peer === p.identifier) return;
      const list = askedBy.get(pp.peer) ?? [];
      list.push({ by: p.identifier, rank: i + 1 });
      askedBy.set(pp.peer, list);
    });
  }
  const out = new Map<string, StudentExplanation>();
  for (const [student, activity] of where) {
    const p = byName.get(student);
    if (!p) continue;
    const parts: string[] = [];
    let base = 0;
    const ap = p.activity.find((a) => a.activity === activity);
    const rank = ranks.get(student)?.get(activity);
    if (ap) {
      const w = Number(ap.weight) || 0;
      base += w;
      const label = rank
        ? `${ordinal(rank)} choice`
        : w <= -10000
          ? "off-limits"
          : "not a choice";
      parts.push(`${label} ${fmt(w)}`);
    } else {
      parts.push(
        scoring.noActivityPenalty
          ? `not a choice ${fmt(-scoring.noActivityPenalty)}`
          : "not a choice",
      );
    }
    let friends = 0;
    p.peer.forEach((pp, i) => {
      if (where.get(pp.peer) !== activity) return;
      const mutual = byName.get(pp.peer)?.peer.some((x) => x.peer === student);
      const w =
        (Number(pp.weight) || 0) *
        (mutual ? scoring.mutualPeerMultiplier : scoring.nonMutualPeerMultiplier);
      base += w;
      friends++;
      parts.push(
        `with ${shortName(pp.peer)} (#${i + 1}${mutual ? ", mutual" : ""}) ${fmt(w)}`,
      );
    });
    if (friends === 0 && p.peer.length) {
      parts.push(
        scoring.noPeerPenalty ? `no friends ${fmt(-scoring.noPeerPenalty)}` : "no friends",
      );
    }
    // One-way requests: someone here asked for this student, but this
    // student didn't list them. The points go to the asker, not to this
    // student's score, so no number is shown.
    for (const { by, rank: r } of askedBy.get(student) ?? []) {
      if (where.get(by) !== activity) continue;
      if (p.peer.some((x) => x.peer === by)) continue; // shown above as mutual
      parts.push(`wanted by ${shortName(by)} (their #${r})`);
    }
    if (
      scoring.lowScoreThreshold > 0 &&
      scoring.lowScorePenalty > 0 &&
      base < scoring.lowScoreThreshold
    ) {
      parts.push(`below ${scoring.lowScoreThreshold} ${fmt(-scoring.lowScorePenalty)}`);
    }
    const filledForm = (ranks.get(student)?.size ?? 0) > 0;
    out.set(student, { activity, rank, friends, filledForm, why: parts.join(" · ") });
  }
  return out;
};

export const buildCompareTable = (
  inputs: CompareInput[],
  prefs: StudentPreferences[],
  rankedPrefs: StudentPreferences[],
  activities: Activity[],
  scoring: ScoringOptions,
): CompareTable => {
  const ranks = new Map<string, Map<string, number>>();
  for (const p of rankedPrefs) {
    const m = new Map<string, number>();
    for (const a of p.activity) if (a.rank && !m.has(a.activity)) m.set(a.activity, a.rank);
    ranks.set(p.identifier, m);
  }
  const blocks = inputs.map((input) => {
    const { totalScore, perStudentScores } = scoreScheduleWithBreakdown(
      input.schedule,
      prefs,
      scoring,
      activities,
    );
    const explained = explainSchedule(input.schedule, prefs, scoring, ranks);
    const sizes = new Map<string, number>();
    for (const { activity } of input.schedule) sizes.set(activity, (sizes.get(activity) || 0) + 1);
    return { input, totalScore, perStudentScores, explained, sizes };
  });

  const BW = 3; // Activity | Score | Why
  const FIRST = 2; // Student | Differs | blocks...
  const width = FIRST + BW * blocks.length;
  const values: (string | number)[][] = [];
  const changed: [number, number][] = [];
  const row = (cells: Record<number, string | number>) => {
    const r: (string | number)[] = new Array(width).fill("");
    for (const [c, v] of Object.entries(cells)) r[Number(c)] = v;
    values.push(r);
    return values.length - 1;
  };
  const perBlock = (first: string, f: (b: (typeof blocks)[number]) => string | number, mark = false) => {
    const cells: Record<number, string | number> = { 0: first };
    blocks.forEach((b, i) => (cells[FIRST + i * BW] = f(b)));
    const r = row(cells);
    if (mark) {
      const v0 = values[r][FIRST];
      blocks.forEach((_, i) => {
        if (i > 0 && values[r][FIRST + i * BW] !== v0) changed.push([r, FIRST + i * BW]);
      });
    }
    return r;
  };

  // ---- Header + summary ----
  {
    const cells: Record<number, string | number> = { 0: "Schedule" };
    blocks.forEach((b, i) => {
      cells[FIRST + i * BW] = b.input.label;
      cells[FIRST + i * BW + 1] = b.totalScore;
      cells[FIRST + i * BW + 2] = b.input.alg || "";
    });
    row(cells);
  }
  const students = prefs.map((p) => p.identifier);
  const count = (b: (typeof blocks)[number], test: (e: StudentExplanation) => boolean) => {
    let n = 0;
    for (const e of b.explained.values()) if (test(e)) n++;
    return n;
  };
  perBlock("Got 1st choice", (b) => count(b, (e) => e.rank === 1), true);
  perBlock("Got 2nd choice", (b) => count(b, (e) => e.rank === 2), true);
  perBlock("Got 3rd choice", (b) => count(b, (e) => e.rank === 3), true);
  perBlock("Got 4th+ choice", (b) => count(b, (e) => (e.rank ?? 0) >= 4), true);
  perBlock("Got none of their choices", (b) => count(b, (e) => e.filledForm && !e.rank), true);
  perBlock("Listed no activities (placed anywhere)", (b) => count(b, (e) => !e.filledForm));
  perBlock("With a requested friend", (b) => count(b, (e) => e.friends > 0), true);
  if (scoring.lowScoreThreshold > 0 && scoring.lowScorePenalty > 0) {
    perBlock(`Below ${scoring.lowScoreThreshold} (penalized)`, (b) =>
      count(b, (e) => e.why.includes(`below ${scoring.lowScoreThreshold}`)), true);
  }
  for (const act of activities) {
    perBlock(`Size: ${act.activity}`, (b) => {
      const n = b.sizes.get(act.activity) || 0;
      return n === 0 ? "closed" : `${n} / ${act.capacity}`;
    }, true);
  }
  row({});

  // ---- Students ----
  const headerCells: Record<number, string | number> = { 0: "Student", 1: "Differs?" };
  blocks.forEach((b, i) => {
    headerCells[FIRST + i * BW] = `${b.input.label}: Activity`;
    headerCells[FIRST + i * BW + 1] = `${b.input.label}: Score`;
    headerCells[FIRST + i * BW + 2] = `${b.input.label}: Why`;
  });
  const studentHeaderRow = row(headerCells);

  const differs = (s: string) => {
    const a0 = blocks[0]?.explained.get(s)?.activity;
    return blocks.some((b) => b.explained.get(s)?.activity !== a0);
  };
  // Moved students first, biggest score swing first; students who moved
  // without any change in score come after them.
  const spread = (s: string) => {
    const scores = blocks.map((b) => b.perStudentScores.get(s) ?? 0);
    return Math.max(...scores) - Math.min(...scores);
  };
  const ordered = [...students].sort((a, b) => {
    const da = differs(a) ? 0 : 1;
    const db = differs(b) ? 0 : 1;
    return da - db || spread(b) - spread(a) || a.localeCompare(b);
  });
  let differingCount = 0;
  for (const s of ordered) {
    const d = differs(s);
    if (d) differingCount++;
    const cells: Record<number, string | number> = { 0: s, 1: d ? "yes" : "" };
    blocks.forEach((b, i) => {
      const e = b.explained.get(s);
      cells[FIRST + i * BW] = e?.activity ?? "(not placed)";
      const sc = b.perStudentScores.get(s);
      cells[FIRST + i * BW + 1] = sc === undefined ? "" : Math.round(sc * 100) / 100;
      cells[FIRST + i * BW + 2] = e?.why ?? "";
    });
    const r = row(cells);
    blocks.forEach((_, i) => {
      if (i > 0 && values[r][FIRST + i * BW] !== values[r][FIRST]) changed.push([r, FIRST + i * BW]);
    });
  }

  return { values, changed, studentHeaderRow, blockWidth: BW, firstBlockCol: FIRST, differingCount };
};
