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

export type SheetTable = {
  /** Rectangular grid of cell values. */
  values: (string | number)[][];
  /** Background color per cell, or null. */
  backgrounds: (string | null)[][];
  /** Cells (row, col, 0-based) to show in bold (changed from the first schedule). */
  bold: [number, number][];
  /** Optional note per header-row cell. */
  headerNotes?: string[];
};

export type CompareTables = {
  /** One column per schedule: totals, choices met, activity sizes. */
  overview: SheetTable;
  /** One row per student; Activity | Score | Why per schedule. */
  rosters: SheetTable & { blockWidth: number; firstBlockCol: number };
  students: number;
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
  missedHandPlacement: boolean; // placed by hand somewhere else (override column)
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
    if (p.fixed && p.fixed === activity) parts.unshift("placed by hand");
    // Scores in a comparison leave out the search penalty for this (see
    // realScore), so a schedule made before the override stays comparable.
    const missedHandPlacement = !!p.fixed && p.fixed !== activity;
    if (missedHandPlacement) parts.unshift(`NOT placed by hand in ${shortActivity(p.fixed!)}`);
    const filledForm = (ranks.get(student)?.size ?? 0) > 0;
    out.set(student, {
      activity,
      rank,
      friends,
      filledForm,
      missedHandPlacement,
      why: parts.join(" · "),
    });
  }
  return out;
};

const LOW = "#f4c7c3"; // below the low-score threshold / negative
const MID = [252, 232, 178]; // pale yellow (score near 0)
const HIGH = [183, 225, 205]; // green (score near the top)
const CHANGED = "#fff2cc";
const CLOSED = "#d9d9d9";
const MISSED = "#e06666"; // not where the override column placed them

/** Heat-map color for a student's score: red if low, yellow→green above. */
export const scoreColor = (score: number, top: number, lowThreshold: number) => {
  if (score < Math.max(lowThreshold, 0) || score < 0) return LOW;
  const t = top > 0 ? Math.max(0, Math.min(1, score / top)) : 1;
  const c = MID.map((m, i) => Math.round(m + (HIGH[i] - m) * t));
  return "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
};

/**
 * Score as the students would feel it. The searches add a huge penalty when a
 * hand-placed student (override column) is somewhere else, to keep them put;
 * in a comparison that penalty would swamp every total, so leave it out and
 * flag the student instead (missedHandPlacement).
 */
export const realScore = (
  schedule: Schedule,
  prefs: StudentPreferences[],
  scoring: ScoringOptions,
  activities: Activity[],
) =>
  scoreScheduleWithBreakdown(
    schedule,
    prefs.map((p) => (p.fixed ? { ...p, fixed: undefined } : p)),
    scoring,
    activities,
  );

const blankGrid = <T>(rows: number, cols: number, v: T): T[][] =>
  Array.from({ length: rows }, () => new Array(cols).fill(v));

export const buildCompareTables = (
  inputs: CompareInput[],
  prefs: StudentPreferences[],
  rankedPrefs: StudentPreferences[],
  activities: Activity[],
  scoring: ScoringOptions,
): CompareTables => {
  const ranks = ranksFromPrefs(rankedPrefs);
  const blocks = inputs.map((input) => {
    const { totalScore, perStudentScores } = realScore(
      input.schedule,
      prefs,
      scoring,
      activities,
    );
    const explained = explainSchedule(input.schedule, prefs, scoring, ranks);
    const sizes = new Map<string, number>();
    for (const { activity } of input.schedule) sizes.set(activity, (sizes.get(activity) || 0) + 1);
    // Shown in headers; the score is recomputed each time, so it never goes stale.
    const display = `${input.label} (${Math.round(totalScore)})`;
    return { input, display, totalScore, perStudentScores, explained, sizes };
  });
  const students = prefs.map((p) => p.identifier);
  const differs = (s: string) => {
    const a0 = blocks[0]?.explained.get(s)?.activity;
    return blocks.some((b) => b.explained.get(s)?.activity !== a0);
  };
  const differingCount = students.filter(differs).length;
  const movedVsFirst = (b: (typeof blocks)[number]) =>
    students.filter((s) => b.explained.get(s)?.activity !== blocks[0].explained.get(s)?.activity)
      .length;
  const count = (b: (typeof blocks)[number], test: (e: StudentExplanation) => boolean) => {
    let n = 0;
    for (const e of b.explained.values()) if (test(e)) n++;
    return n;
  };
  const lowOn = scoring.lowScoreThreshold > 0 && scoring.lowScorePenalty > 0;

  // ---- Overview: Measure | Limits | #1 | #2 | ... ----
  const metrics: { label: string; limits?: string; f: (b: (typeof blocks)[number]) => string | number; size?: boolean }[] = [
    { label: "Total score", f: (b) => b.totalScore },
    { label: "Made by", f: (b) => b.input.alg || "" },
    { label: "Students placed differently than #1", f: movedVsFirst },
    { label: "Got 1st choice", f: (b) => count(b, (e) => e.rank === 1) },
    { label: "Got 2nd choice", f: (b) => count(b, (e) => e.rank === 2) },
    { label: "Got 3rd choice", f: (b) => count(b, (e) => e.rank === 3) },
    { label: "Got 4th+ choice", f: (b) => count(b, (e) => (e.rank ?? 0) >= 4) },
    { label: "Got none of their choices", f: (b) => count(b, (e) => e.filledForm && !e.rank) },
    { label: "Listed no activities (placed anywhere)", f: (b) => count(b, (e) => !e.filledForm) },
    { label: "With a requested friend", f: (b) => count(b, (e) => e.friends > 0) },
  ];
  if (lowOn) {
    metrics.push({
      label: `Below ${scoring.lowScoreThreshold} (penalized)`,
      f: (b) => count(b, (e) => e.why.includes(`below ${scoring.lowScoreThreshold}`)),
    });
  }
  if (prefs.some((p) => p.fixed)) {
    metrics.push({
      label: "Not where placed by hand",
      f: (b) => count(b, (e) => e.missedHandPlacement),
    });
  }
  metrics.push({ label: "", f: () => "" });
  for (const act of activities) {
    metrics.push({
      label: act.activity,
      limits: act.minSize ? `${act.minSize}–${act.capacity}` : `up to ${act.capacity}`,
      f: (b) => b.sizes.get(act.activity) || 0,
      size: true,
    });
  }
  const OV_FIRST = 2;
  const ovCols = OV_FIRST + blocks.length;
  const ovValues: (string | number)[][] = [
    ["Measure", "Limits", ...blocks.map((b) => b.display)],
  ];
  const ovBg = blankGrid<string | null>(metrics.length + 1, ovCols, null);
  const ovBold: [number, number][] = [];
  metrics.forEach((m, k) => {
    const r = k + 1;
    const vals = blocks.map((b) => (m.label ? m.f(b) : ""));
    ovValues.push([m.label, m.limits ?? "", ...vals]);
    vals.forEach((v, i) => {
      const c = OV_FIRST + i;
      if (m.size && v === 0) ovBg[r][c] = CLOSED;
      else if (i > 0 && m.label && m.label !== "Made by" && v !== vals[0]) {
        ovBg[r][c] = CHANGED;
        ovBold.push([r, c]);
      }
    });
  });

  // ---- Rosters: Student | Moves? | (Activity | Score | Why) per schedule ----
  const BW = 3;
  const FIRST = 2;
  const width = FIRST + BW * blocks.length;
  const header: (string | number)[] = ["Student", "Moves?"];
  const notes: string[] = ["", "Blank if every schedule puts the student in the same place."];
  blocks.forEach((b, i) => {
    header.push(`${b.display} Activity`, `${b.display} Score`, `${b.display} Why`);
    const lines = [
      `${b.input.label}: ${b.input.alg || ""}`.trim(),
      `Total ${b.totalScore}`,
      i > 0 ? `${movedVsFirst(b)} students placed differently than ${blocks[0].input.label}` : "",
      `1st/2nd/3rd/4th+ choice: ${[1, 2, 3].map((r) => count(b, (e) => e.rank === r)).join("/")}/${count(b, (e) => (e.rank ?? 0) >= 4)}`,
      `None of their choices: ${count(b, (e) => e.filledForm && !e.rank)}`,
      "Activity cells are shaded by the student's score: red = low, yellow → green = higher.",
    ].filter(Boolean);
    notes.push(lines.join("\n"), "", "");
  });

  // Heat-map top: the 90th percentile of positive scores, so a few huge
  // friend bonuses don't wash out everyone else.
  const positives: number[] = [];
  for (const b of blocks) for (const v of b.perStudentScores.values()) if (v > 0) positives.push(v);
  positives.sort((a, b) => a - b);
  const top = positives.length ? positives[Math.floor(positives.length * 0.9)] : 1;

  const spread = (s: string) => {
    const scores = blocks.map((b) => b.perStudentScores.get(s) ?? 0);
    return Math.max(...scores) - Math.min(...scores);
  };
  const ordered = [...students].sort((a, b) => {
    const da = differs(a) ? 0 : 1;
    const db = differs(b) ? 0 : 1;
    return da - db || spread(b) - spread(a) || a.localeCompare(b);
  });
  const rValues: (string | number)[][] = [header];
  const rBg = blankGrid<string | null>(ordered.length + 1, width, null);
  const rBold: [number, number][] = [];
  ordered.forEach((s, k) => {
    const r = k + 1;
    const row: (string | number)[] = [s, differs(s) ? "yes" : ""];
    blocks.forEach((b, i) => {
      const e = b.explained.get(s);
      const sc = b.perStudentScores.get(s);
      row.push(
        e?.activity ?? "(not placed)",
        sc === undefined ? "" : Math.round(sc * 100) / 100,
        e?.why ?? "",
      );
      const c = FIRST + i * BW;
      if (e?.missedHandPlacement) rBg[r][c] = MISSED;
      else if (sc !== undefined) rBg[r][c] = scoreColor(sc, top, lowOn ? scoring.lowScoreThreshold : 0);
      if (i > 0 && e?.activity !== blocks[0].explained.get(s)?.activity) rBold.push([r, c]);
    });
    rValues.push(row);
  });

  return {
    overview: { values: ovValues, backgrounds: ovBg, bold: ovBold },
    rosters: {
      values: rValues,
      backgrounds: rBg,
      bold: rBold,
      headerNotes: notes,
      blockWidth: BW,
      firstBlockCol: FIRST,
    },
    students: students.length,
    differingCount,
  };
};

// ---- Short "what's different" summaries for the sidebar ----

export type ScheduleSummary = {
  score: number;
  choice: [number, number, number, number]; // got 1st, 2nd, 3rd, 4th+
  noChoice: number; // filled in the form, got none of their choices
  withFriend: number;
  sizes: Map<string, number>;
  where: Map<string, string>;
};

/** Form ranks, read from `rank` on each activity preference. */
export const ranksFromPrefs = (prefs: StudentPreferences[]) => {
  const ranks = new Map<string, Map<string, number>>();
  for (const p of prefs) {
    const m = new Map<string, number>();
    for (const a of p.activity) if (a.rank && !m.has(a.activity)) m.set(a.activity, a.rank);
    ranks.set(p.identifier, m);
  }
  return ranks;
};

export const summarizeSchedule = (
  schedule: Schedule,
  prefs: StudentPreferences[],
  activities: Activity[],
  scoring: ScoringOptions,
  ranks = ranksFromPrefs(prefs),
): ScheduleSummary => {
  const { totalScore } = realScore(schedule, prefs, scoring, activities);
  const explained = explainSchedule(schedule, prefs, scoring, ranks);
  const choice: [number, number, number, number] = [0, 0, 0, 0];
  let noChoice = 0;
  let withFriend = 0;
  for (const e of explained.values()) {
    if (e.rank) choice[Math.min(e.rank, 4) - 1]++;
    else if (e.filledForm) noChoice++;
    if (e.friends > 0) withFriend++;
  }
  const sizes = new Map<string, number>();
  const where = new Map<string, string>();
  for (const { student, activity } of schedule) {
    if (where.has(student)) continue;
    where.set(student, activity);
    sizes.set(activity, (sizes.get(activity) || 0) + 1);
  }
  return { score: totalScore, choice, noChoice, withFriend, sizes, where };
};

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "±0");

export type DifferenceDetails = {
  scoreDelta: number;
  moved: number;
  /** Activities whose size changed, openings/closings first, then biggest. */
  sizes: { activity: string; name: string; from: number; to: number }[];
  /** Choice counts that changed ("1st", "2nd", ..., "no choice", "with friend"). */
  counts: { label: string; from: number; to: number }[];
};

/** How `other` differs from `base`, as data (for tables). */
export const differenceDetails = (
  base: ScheduleSummary,
  other: ScheduleSummary,
  activities: Activity[],
): DifferenceDetails => {
  let moved = 0;
  for (const [s, a] of other.where) if (base.where.get(s) !== a) moved++;
  // Short names only where unambiguous.
  const short = new Map(activities.map((a) => [a.activity, shortActivity(a.activity)]));
  const shortCount = new Map<string, number>();
  for (const v of short.values()) shortCount.set(v, (shortCount.get(v) || 0) + 1);
  const nameOf = (a: string) => {
    const sh = short.get(a)!;
    return shortCount.get(sh)! > 1 ? a : sh;
  };
  const sizes = activities
    .map((act) => ({
      activity: act.activity,
      name: nameOf(act.activity),
      from: base.sizes.get(act.activity) || 0,
      to: other.sizes.get(act.activity) || 0,
    }))
    .filter(({ from, to }) => from !== to)
    .sort((x, y) => {
      const wx = x.from === 0 || x.to === 0 ? 1e6 : Math.abs(x.to - x.from);
      const wy = y.from === 0 || y.to === 0 ? 1e6 : Math.abs(y.to - y.from);
      return wy - wx;
    });
  const counts: DifferenceDetails["counts"] = [];
  ["1st", "2nd", "3rd", "4th+"].forEach((label, i) => {
    if (other.choice[i] !== base.choice[i]) {
      counts.push({ label: `${label} choice`, from: base.choice[i], to: other.choice[i] });
    }
  });
  if (other.noChoice !== base.noChoice) {
    counts.push({ label: "no choice", from: base.noChoice, to: other.noChoice });
  }
  if (other.withFriend !== base.withFriend) {
    counts.push({ label: "with a friend", from: base.withFriend, to: other.withFriend });
  }
  return { scoreDelta: Math.round(other.score - base.score), moved, sizes, counts };
};

/**
 * One line: how `other` differs from `base` (for tooltips).
 * e.g. "−598 · 41 move · Philly opens (8) · Nashua 6→1 · 1st +6"
 */
export const describeDifference = (
  base: ScheduleSummary,
  other: ScheduleSummary,
  activities: Activity[],
): string => {
  const d = differenceDetails(base, other, activities);
  const parts: string[] = [signed(d.scoreDelta), `${d.moved} move`];
  const MAX_SIZES = 5;
  for (const { name, from, to } of d.sizes.slice(0, MAX_SIZES)) {
    if (from === 0) parts.push(`${name} opens (${to})`);
    else if (to === 0) parts.push(`${name} closes (was ${from})`);
    else parts.push(`${name} ${from}→${to}`);
  }
  if (d.sizes.length > MAX_SIZES) parts.push(`${d.sizes.length - MAX_SIZES} more size changes`);
  const labels: Record<string, string> = {
    "1st choice": "1st", "2nd choice": "2nd", "3rd choice": "3rd", "4th+ choice": "4th+",
    "no choice": "no choice", "with a friend": "with friend",
  };
  for (const c of d.counts) parts.push(`${labels[c.label] ?? c.label} ${signed(c.to - c.from)}`);
  return parts.join(" · ");
};

/** "Hidden Philadelphia (Philadelphia, PA)" -> "Hidden Philadelphia";
 * "Adulting: Car, Home…" -> "Adulting". */
export const shortActivity = (name: string) => {
  const cut = name.split(/[:(]/)[0].trim();
  return cut.length > 22 ? cut.slice(0, 21) + "…" : cut || name;
};

// ---- Reading a written comparison back ----

const ROSTER_ACTIVITY_HEADER = /^(.*?)(?: \([^)]*\))? Activity$/;

/**
 * Recover the schedules on a Rosters sheet (as written by buildCompareTables)
 * from its values: each "<label> (<score>) Activity" column is one schedule.
 * `madeBy` maps label -> algorithm, from the Overview sheet if available.
 */
export const readRosterSchedules = (
  values: unknown[][],
  madeBy: Map<string, string> = new Map(),
): CompareInput[] => {
  if (!values.length) return [];
  const header = values[0].map((v) => String(v ?? ""));
  if (header[0] !== "Student") return [];
  const out: CompareInput[] = [];
  header.forEach((h, c) => {
    const m = h.match(ROSTER_ACTIVITY_HEADER);
    if (!m || c === 0) return;
    const label = m[1];
    const schedule: Schedule = [];
    for (const row of values.slice(1)) {
      const student = String(row[0] ?? "").trim();
      const activity = String(row[c] ?? "").trim();
      if (!student || !activity || activity === "(not placed)") continue;
      schedule.push({ student, activity });
    }
    out.push({ label, alg: madeBy.get(label), schedule });
  });
  return out;
};

/** label -> "Made by" from Overview sheet values. */
export const readOverviewMadeBy = (values: unknown[][]): Map<string, string> => {
  const map = new Map<string, string>();
  if (!values.length) return map;
  const header = values[0].map((v) => String(v ?? ""));
  const row = values.find((r) => r[0] === "Made by");
  if (!row) return map;
  header.forEach((h, c) => {
    if (c < 2 || !h) return;
    const label = h.replace(/ \([^)]*\)$/, "");
    map.set(label, String(row[c] ?? ""));
  });
  return map;
};

/** True if two schedules put every student in the same place. */
export const sameSchedule = (a: Schedule, b: Schedule) => {
  if (a.length !== b.length) return false;
  const where = new Map(a.map((x) => [x.student, x.activity]));
  return b.every((x) => where.get(x.student) === x.activity);
};

