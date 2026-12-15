import type {
  Schedule,
  Activity,
  StudentPreferences,
  ScoringOptions,
} from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import {
  FIXED_PLACEMENT_PENALTY,
  scoreSchedule,
  validateSchedule,
} from "../scoring/scoreSchedule";

/*
 * Ejection-chain improver.
 *
 * Pairwise swaps can't find improvements that only pay off when several
 * students move together: a good move into a FULL activity needs someone to
 * leave it, and that person needs somewhere to go; a move OUT of an activity
 * sitting at its MINIMUM needs someone to replace them. Real gains often look
 * like "A moves to her 1st choice, which bumps B to his 2nd choice, which
 * leaves Northern one short, so C (whose friends are there) fills in".
 *
 * This search starts from every single move that helps on its own, then
 * repairs whatever it broke (over capacity / under minimum) one move at a
 * time, up to `maxDepth` moves. It keeps a chain going only while the chain's
 * total gain so far is positive (the Lin-Kernighan gain rule), and only tries
 * the `beamWidth` best repairs at each step. Moves are scored incrementally:
 * a move only changes the mover's score and the scores of students who listed
 * the mover as a peer, so each candidate costs a handful of lookups instead of
 * a full rescore.
 */

export type ChainOptions = {
  maxDepth: number; // most moves in one chain
  beamWidth: number; // repairs tried at each step
  maxChains: number; // improving chains to apply per call
  /** Most candidate moves to score while looking for one chain. Keeps a
   * schedule with nothing left to find (or a messy, invalid one) from
   * searching a huge tree; real finds on a 300-student camp take far less. */
  maxEvaluations: number;
  /** Called with a description of each applied chain (for logging). */
  onChain?: (description: ChainDescription) => void;
};

export type ChainDescription = {
  gain: number;
  moves: { student: string; from: string; to: string }[];
};

const DEFAULT_CHAIN_OPTIONS: ChainOptions = {
  maxDepth: 5,
  beamWidth: 6,
  maxChains: 200,
  maxEvaluations: 2_000_000,
};

const EPS = 1e-9;

export const improveWithChains = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS,
  options: Partial<ChainOptions> = {},
): { schedule: Schedule; improved: boolean; chains: ChainDescription[] } => {
  const opts = { ...DEFAULT_CHAIN_OPTIONS, ...options };
  const startValid = !validateSchedule(schedule, activities);

  // ---- Index everything ----
  const actIndex = new Map<string, number>();
  activities.forEach((a, i) => actIndex.set(a.activity, i));
  const nActs = activities.length;
  const cap = activities.map((a) => a.capacity);
  const min = activities.map((a) => a.minSize || 0);

  const prefByName = new Map(studentPreferences.map((p) => [p.identifier, p]));
  // Only students who are both scheduled and have preferences are scored.
  const names: string[] = [];
  const studentIndex = new Map<string, number>();
  const assign: number[] = [];
  const count = new Array(nActs).fill(0);
  const unscoredRows: Schedule = [];
  for (const row of schedule) {
    const a = actIndex.get(row.activity);
    if (a === undefined || !prefByName.has(row.student) || studentIndex.has(row.student)) {
      // Unknown activity / no preferences / duplicate: leave untouched.
      unscoredRows.push(row);
      if (a !== undefined) count[a]++;
      continue;
    }
    studentIndex.set(row.student, names.length);
    names.push(row.student);
    assign.push(a);
    count[a]++;
  }
  const n = names.length;

  // Activity weight (first match wins, as in scoreSchedule); NaN = not listed.
  const actW: Float64Array[] = [];
  const peers: { q: number; w: number }[][] = [];
  const rev: number[][] = Array.from({ length: n }, () => []);
  for (let s = 0; s < n; s++) {
    const p = prefByName.get(names[s])!;
    const row = new Float64Array(nActs).fill(NaN);
    for (const ap of p.activity) {
      const a = actIndex.get(ap.activity);
      if (a !== undefined && Number.isNaN(row[a])) row[a] = Number(ap.weight) || 0;
    }
    actW.push(row);
    const list: { q: number; w: number }[] = [];
    for (const pp of p.peer) {
      const q = studentIndex.get(pp.peer);
      if (q === undefined) continue;
      const mutual = prefByName.get(pp.peer)?.peer.some((x) => x.peer === names[s]);
      const mult = mutual
        ? scoringOptions.mutualPeerMultiplier
        : scoringOptions.nonMutualPeerMultiplier;
      list.push({ q, w: (Number(pp.weight) || 0) * mult });
    }
    peers.push(list);
  }
  for (let s = 0; s < n; s++) for (const { q } of peers[s]) rev[q].push(s);
  // Hand-placed students: index of the activity they must be in, or -1.
  const fixedAt = names.map((name) => {
    const f = prefByName.get(name)!.fixed;
    return f === undefined ? -1 : actIndex.get(f) ?? -1;
  });

  // ---- Incremental scoring (mirrors scoreScheduleWithBreakdown) ----
  const studentScore = (s: number): number => {
    const a = assign[s];
    const w = actW[s][a];
    const hasActivity = !Number.isNaN(w);
    let base = hasActivity ? w : 0;
    let peerMatches = 0;
    for (const { q, w: pw } of peers[s]) {
      if (assign[q] === a) {
        base += pw;
        peerMatches++;
      }
    }
    let score = base;
    if (!hasActivity && scoringOptions.noActivityPenalty) score -= scoringOptions.noActivityPenalty;
    if (peerMatches === 0 && scoringOptions.noPeerPenalty) score -= scoringOptions.noPeerPenalty;
    if (
      scoringOptions.lowScoreThreshold > 0 &&
      scoringOptions.lowScorePenalty > 0 &&
      base < scoringOptions.lowScoreThreshold
    ) {
      score -= scoringOptions.lowScorePenalty;
    }
    if (fixedAt[s] >= 0 && a !== fixedAt[s]) score -= FIXED_PLACEMENT_PENALTY;
    return score;
  };
  const closedPenalty = (a: number, c: number) =>
    scoringOptions.closedActivityPenalty > 0 && (c === 0 || c < min[a])
      ? scoringOptions.closedActivityPenalty
      : 0;

  // Apply a move and return the exact change in total score.
  let evaluations = 0;
  const moveDelta = (s: number, to: number): number => {
    evaluations++;
    const from = assign[s];
    let before = studentScore(s);
    for (const r of rev[s]) before += studentScore(r);
    const penBefore = closedPenalty(from, count[from]) + closedPenalty(to, count[to]);
    assign[s] = to;
    count[from]--;
    count[to]++;
    let after = studentScore(s);
    for (const r of rev[s]) after += studentScore(r);
    const penAfter = closedPenalty(from, count[from]) + closedPenalty(to, count[to]);
    return after - before - (penAfter - penBefore);
  };
  const undoMove = (s: number, from: number) => {
    count[assign[s]]--;
    count[from]++;
    assign[s] = from;
  };

  const isBroken = (a: number) => count[a] > cap[a] || (count[a] > 0 && count[a] < min[a]);
  // Activities that were already broken at the start aren't ours to fix.
  const brokenAtStart = new Set<number>();
  for (let a = 0; a < nActs; a++) if (isBroken(a)) brokenAtStart.add(a);

  // ---- Depth-first chain search ----
  type Step = { s: number; from: number };
  const chain: Step[] = [];
  const moved = new Set<number>();
  const touched: number[] = [];

  const openViolation = (): number => {
    for (const a of touched) if (!brokenAtStart.has(a) && isBroken(a)) return a;
    return -1;
  };

  const extend = (depth: number, gain: number): boolean => {
    const v = openViolation();
    if (v === -1) return gain > EPS;
    if (depth >= opts.maxDepth || evaluations > opts.maxEvaluations) return false;

    const candidates: { s: number; to: number; d: number }[] = [];
    if (count[v] > cap[v]) {
      // Over capacity: someone in v (not already moved) goes elsewhere.
      for (let s = 0; s < n; s++) {
        if (assign[s] !== v || moved.has(s)) continue;
        for (let to = 0; to < nActs; to++) {
          if (to === v || cap[to] === 0) continue;
          const d = moveDelta(s, to);
          undoMove(s, v);
          if (gain + d > EPS) candidates.push({ s, to, d });
        }
      }
    } else {
      // Under minimum: someone (not already moved) joins v.
      for (let s = 0; s < n; s++) {
        if (assign[s] === v || moved.has(s)) continue;
        const from = assign[s];
        const d = moveDelta(s, v);
        undoMove(s, from);
        if (gain + d > EPS) candidates.push({ s, to: v, d });
      }
    }
    candidates.sort((x, y) => y.d - x.d);
    for (const c of candidates.slice(0, opts.beamWidth)) {
      const from = assign[c.s];
      const d = moveDelta(c.s, c.to);
      chain.push({ s: c.s, from });
      moved.add(c.s);
      touched.push(from, c.to);
      if (extend(depth + 1, gain + d)) return true;
      touched.length -= 2;
      moved.delete(c.s);
      chain.pop();
      undoMove(c.s, from);
    }
    return false;
  };

  const findChain = (): boolean => {
    evaluations = 0;
    // Every single move that helps on its own is a possible chain start.
    const starts: { s: number; to: number; d: number }[] = [];
    for (let s = 0; s < n; s++) {
      const from = assign[s];
      for (let to = 0; to < nActs; to++) {
        if (to === from || cap[to] === 0) continue;
        const d = moveDelta(s, to);
        undoMove(s, from);
        if (d > EPS) starts.push({ s, to, d });
      }
    }
    starts.sort((x, y) => y.d - x.d);
    for (const st of starts) {
      if (evaluations > opts.maxEvaluations) break;
      const from = assign[st.s];
      const d = moveDelta(st.s, st.to);
      chain.push({ s: st.s, from });
      moved.add(st.s);
      touched.push(from, st.to);
      if (extend(1, d)) return true; // caller re-verifies with a full rescore
      touched.length = 0;
      moved.clear();
      chain.length = 0;
      undoMove(st.s, from);
    }
    return false;
  };

  const toSchedule = (): Schedule => [
    ...names.map((student, s) => ({ student, activity: activities[assign[s]].activity })),
    ...unscoredRows,
  ];

  let currentScore = scoreSchedule(schedule, studentPreferences, scoringOptions, activities);
  let current = schedule;
  const applied: ChainDescription[] = [];
  for (let i = 0; i < opts.maxChains; i++) {
    const snapshot = assign.slice();
    const countSnapshot = count.slice();
    if (!findChain()) break;
    const steps = chain.map(({ s, from }) => ({
      student: names[s],
      from: activities[from].activity,
      to: activities[assign[s]].activity,
    }));
    chain.length = 0;
    moved.clear();
    touched.length = 0;
    const candidate = toSchedule();
    const candidateScore = scoreSchedule(candidate, studentPreferences, scoringOptions, activities);
    const validOk = !startValid || !validateSchedule(candidate, activities);
    if (candidateScore <= currentScore || !validOk) {
      // Incremental and full scoring disagree; trust the full score and stop.
      for (let s = 0; s < n; s++) assign[s] = snapshot[s];
      for (let a = 0; a < nActs; a++) count[a] = countSnapshot[a];
      break;
    }
    const description = { gain: candidateScore - currentScore, moves: steps };
    applied.push(description);
    opts.onChain?.(description);
    current = candidate;
    currentScore = candidateScore;
  }
  return { schedule: current, improved: applied.length > 0, chains: applied };
};
