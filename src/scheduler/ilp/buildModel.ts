import type {
  Activity,
  Schedule,
  ScoringOptions,
  StudentPreferences,
} from "../../types";

/*
 * Exact "best schedule" model for an integer-programming solver (HiGHS).
 *
 * Instead of searching from schedule to schedule, we describe the whole
 * scoring system as a set of yes/no variables and straight-line rules, and let
 * the solver find the assignment with the highest score. The solver also
 * proves an upper bound ("no schedule can beat X"), so when the best schedule
 * found meets that bound we know it is optimal for these weights.
 *
 * Variables:
 *   x[s,a]  1 if student s goes to activity a
 *   y[p,a]  1 if both students of peer pair p are in activity a
 *   o[a]    1 if activity a runs (needed for minimum sizes / closed penalty)
 *   u[s]    1 if student s falls below the low-score threshold
 *   z[s]    1 if student s gets none of their listed peers
 *
 * The objective is the same total as scoreScheduleWithBreakdown (before its
 * final Math.floor), split into: activity weights on x, pair weights on y,
 * penalties on u / z / o, and a constant offset for things no choice can
 * change (a student listing themself as a peer, a student who listed no peers).
 */

export type IlpOptions = {
  /** Leave out placements whose activity weight is at or below this. They are
   * never worth it, and leaving them out makes the model much smaller. If
   * that makes the model impossible, solveBest retries with them in. */
  forbidBelow?: number;
  /** Activities that must run (be open at or above their minimum). */
  forceOpen?: string[];
  /** Activities that must not run. */
  forceClosed?: string[];
};

export type ModelArrays = {
  numCols: number;
  numRows: number;
  offset: number;
  colCost: Float64Array;
  colLower: Float64Array;
  colUpper: Float64Array;
  rowLower: Float64Array;
  rowUpper: Float64Array;
  integrality: Int32Array;
  matrix: {
    format: "csr";
    numRows: number;
    numCols: number;
    starts: Int32Array;
    indices: Int32Array;
    values: Float64Array;
  };
};

export type BuiltModel = {
  model: ModelArrays;
  /** Turn solver column values back into a schedule. */
  decode: (colValue: ArrayLike<number>) => Schedule;
  /** Full column vector for a schedule (for a warm start), or null if the
   * schedule uses a placement the model left out. */
  encode: (schedule: Schedule) => Float64Array | null;
  stats: { students: number; placements: number; pairs: number };
};

const INF = Infinity;

export const buildModel = (
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoring: ScoringOptions,
  options: IlpOptions = {},
): BuiltModel => {
  const forbidBelow = options.forbidBelow ?? -Infinity;
  const forceOpen = new Set(options.forceOpen ?? []);
  const forceClosed = new Set(options.forceClosed ?? []);

  // ---- columns ----
  const cost: number[] = [];
  const lower: number[] = [];
  const upper: number[] = [];
  const integer: number[] = [];
  const addCol = (lb: number, ub: number, c: number, isInt: boolean) => {
    cost.push(c);
    lower.push(lb);
    upper.push(ub);
    integer.push(isInt ? 1 : 0);
    return cost.length - 1;
  };
  // ---- rows (CSR) ----
  const rowLower: number[] = [];
  const rowUpper: number[] = [];
  const starts: number[] = [0];
  const indices: number[] = [];
  const values: number[] = [];
  const addRow = (lb: number, ub: number, idx: number[], val: number[]) => {
    for (let k = 0; k < idx.length; k++) {
      indices.push(idx[k]);
      values.push(val[k]);
    }
    starts.push(indices.length);
    rowLower.push(lb);
    rowUpper.push(ub);
  };
  let offset = 0;

  const nActs = activities.length;
  const actIndex = new Map<string, number>();
  activities.forEach((a, i) => actIndex.set(a.activity, i));

  // One entry per student (first preference row wins on duplicates).
  const students: StudentPreferences[] = [];
  const studentIndex = new Map<string, number>();
  for (const p of studentPreferences) {
    if (studentIndex.has(p.identifier)) continue;
    studentIndex.set(p.identifier, students.length);
    students.push(p);
  }
  const n = students.length;

  // Activity weight, first match wins (as in the scorer); NaN = not listed.
  const actW: Float64Array[] = students.map((p) => {
    const row = new Float64Array(nActs).fill(NaN);
    for (const ap of p.activity) {
      const a = actIndex.get(ap.activity);
      if (a !== undefined && Number.isNaN(row[a])) row[a] = Number(ap.weight) || 0;
    }
    return row;
  });
  const placementValue = (s: number, a: number) => {
    const w = actW[s][a];
    return Number.isNaN(w) ? -(scoring.noActivityPenalty || 0) : w;
  };
  const baseWeight = (s: number, a: number) => {
    const w = actW[s][a];
    return Number.isNaN(w) ? 0 : w;
  };

  // x[s][a] column, or -1 if left out
  const x: Int32Array[] = [];
  for (let s = 0; s < n; s++) {
    const row = new Int32Array(nActs).fill(-1);
    // Hand-placed students get only their one placement: a hard rule.
    const fixedA = students[s].fixed === undefined ? undefined : actIndex.get(students[s].fixed!);
    for (let a = 0; a < nActs; a++) {
      if (fixedA !== undefined && a !== fixedA) continue;
      if (fixedA === undefined && baseWeight(s, a) <= forbidBelow) continue;
      row[a] = addCol(0, 1, placementValue(s, a), true);
    }
    x.push(row);
  }

  // Peer weights credited to each student's base score, per unordered pair.
  // selfConst: a student who lists themself always "matches".
  const selfConst = new Float64Array(n);
  const pairOf = new Map<string, { s: number; q: number; ws: number; wq: number }>();
  const listsAnyPeer = new Uint8Array(n); // has a peer entry that can ever match
  for (let s = 0; s < n; s++) {
    for (const pp of students[s].peer) {
      const q = studentIndex.get(pp.peer);
      if (q === undefined) continue;
      const mutual = students[q].peer.some((r) => r.peer === students[s].identifier);
      const w =
        (Number(pp.weight) || 0) *
        (mutual ? scoring.mutualPeerMultiplier : scoring.nonMutualPeerMultiplier);
      if (q === s) {
        selfConst[s] += w;
        listsAnyPeer[s] = 2; // always has a match
        continue;
      }
      if (!listsAnyPeer[s]) listsAnyPeer[s] = 1;
      const key = s < q ? `${s},${q}` : `${q},${s}`;
      let pair = pairOf.get(key);
      if (!pair) {
        pair = { s: Math.min(s, q), q: Math.max(s, q), ws: 0, wq: 0 };
        pairOf.set(key, pair);
      }
      if (s === pair.s) pair.ws += w;
      else pair.wq += w;
    }
  }

  // y columns; remember per-student terms for the low-score / no-peer rows
  const baseTerms: { col: number; w: number }[][] = Array.from({ length: n }, () => []);
  const peerMatchCols: number[][] = Array.from({ length: n }, () => []);
  let pairCount = 0;
  for (const { s, q, ws, wq } of pairOf.values()) {
    pairCount++;
    const exact = ws < 0 || wq < 0; // pin y exactly when a weight could push it down
    for (let a = 0; a < nActs; a++) {
      const xs = x[s][a];
      const xq = x[q][a];
      if (xs < 0 || xq < 0) continue;
      const y = addCol(0, 1, ws + wq, false);
      addRow(-INF, 0, [y, xs], [1, -1]);
      addRow(-INF, 0, [y, xq], [1, -1]);
      if (exact) addRow(-1, INF, [y, xs, xq], [1, -1, -1]);
      // A pair only counts as a peer match for the student(s) who listed it.
      const sListed = students[s].peer.some((r) => r.peer === students[q].identifier);
      const qListed = students[q].peer.some((r) => r.peer === students[s].identifier);
      if (sListed) {
        baseTerms[s].push({ col: y, w: ws });
        peerMatchCols[s].push(y);
      }
      if (qListed) {
        baseTerms[q].push({ col: y, w: wq });
        peerMatchCols[q].push(y);
      }
    }
  }

  // each student in exactly one activity
  for (let s = 0; s < n; s++) {
    const idx: number[] = [];
    for (let a = 0; a < nActs; a++) if (x[s][a] >= 0) idx.push(x[s][a]);
    addRow(1, 1, idx, idx.map(() => 1));
  }

  // capacity, minimum, open/closed
  const closedPenalty = scoring.closedActivityPenalty || 0;
  for (let a = 0; a < nActs; a++) {
    const idx: number[] = [];
    for (let s = 0; s < n; s++) if (x[s][a] >= 0) idx.push(x[s][a]);
    const ones = idx.map(() => 1);
    const cap = activities[a].capacity;
    const min = activities[a].minSize || 0;
    const name = activities[a].activity;
    const needOpen = min > 0 || closedPenalty > 0 || forceOpen.has(name) || forceClosed.has(name);
    if (!needOpen) {
      addRow(-INF, cap, idx, ones);
      continue;
    }
    const lb = forceOpen.has(name) ? 1 : 0;
    const ub = forceClosed.has(name) ? 0 : 1;
    // closed penalty: -P for each closed activity = -P + P*o
    const o = addCol(lb, ub, closedPenalty, true);
    offset -= closedPenalty;
    addRow(-INF, 0, [...idx, o], [...ones, -cap]); // count <= cap * open
    addRow(0, INF, [...idx, o], [...ones, -Math.max(min, 1)]); // count >= max(min,1) * open
  }

  // no-peer penalty
  const noPeer = scoring.noPeerPenalty || 0;
  if (noPeer) {
    for (let s = 0; s < n; s++) {
      if (listsAnyPeer[s] === 2) continue;
      if (peerMatchCols[s].length === 0) {
        offset -= noPeer; // can never match anyone
        continue;
      }
      const z = addCol(0, 1, -noPeer, true);
      addRow(1, INF, [z, ...peerMatchCols[s]], [1, ...peerMatchCols[s].map(() => 1)]);
    }
  }

  // low-score penalty: base + M*u >= threshold
  const T = scoring.lowScoreThreshold || 0;
  const lowP = scoring.lowScorePenalty || 0;
  if (T > 0 && lowP > 0) {
    for (let s = 0; s < n; s++) {
      let minBase = selfConst[s];
      let minAct = Infinity;
      const idx: number[] = [];
      const val: number[] = [];
      for (let a = 0; a < nActs; a++) {
        if (x[s][a] < 0) continue;
        idx.push(x[s][a]);
        val.push(baseWeight(s, a));
        minAct = Math.min(minAct, baseWeight(s, a));
      }
      minBase += minAct === Infinity ? 0 : minAct;
      for (const { col, w } of baseTerms[s]) {
        idx.push(col);
        val.push(w);
        if (w < 0) minBase += w;
      }
      const need = T - selfConst[s];
      if (minBase >= T) continue; // can never fall below
      const u = addCol(0, 1, -lowP, true);
      idx.push(u);
      val.push(T - minBase);
      addRow(need - 1e-7, INF, idx, val);
    }
  }

  for (let s = 0; s < n; s++) offset += selfConst[s];

  const numCols = cost.length;
  const numRows = rowLower.length;
  const model: ModelArrays = {
    numCols,
    numRows,
    offset,
    colCost: Float64Array.from(cost),
    colLower: Float64Array.from(lower),
    colUpper: Float64Array.from(upper),
    rowLower: Float64Array.from(rowLower),
    rowUpper: Float64Array.from(rowUpper),
    integrality: Int32Array.from(integer),
    matrix: {
      format: "csr",
      numRows,
      numCols,
      starts: Int32Array.from(starts),
      indices: Int32Array.from(indices),
      values: Float64Array.from(values),
    },
  };

  const decode = (colValue: ArrayLike<number>): Schedule => {
    const schedule: Schedule = [];
    for (let s = 0; s < n; s++) {
      let best = -1;
      let bestVal = -1;
      for (let a = 0; a < nActs; a++) {
        const c = x[s][a];
        if (c >= 0 && colValue[c] > bestVal) {
          bestVal = colValue[c];
          best = a;
        }
      }
      if (best >= 0) {
        schedule.push({ student: students[s].identifier, activity: activities[best].activity });
      }
    }
    return schedule;
  };

  // Warm start: set x from the schedule and every helper variable to the
  // value the schedule implies, so the solver can accept it as-is.
  const encode = (schedule: Schedule): Float64Array | null => {
    const where = new Int32Array(n).fill(-1);
    for (const { student, activity } of schedule) {
      const s = studentIndex.get(student);
      const a = actIndex.get(activity);
      if (s === undefined || a === undefined || where[s] >= 0) continue;
      where[s] = a;
    }
    const v = new Float64Array(numCols);
    for (let s = 0; s < n; s++) {
      if (where[s] < 0 || x[s][where[s]] < 0) return null;
      v[x[s][where[s]]] = 1;
    }
    // Derive helper columns from the rows: any column that only appears with
    // x's is set by a quick fixed-point pass over the rows it bounds.
    // Simpler and exact: recompute each helper from its definition.
    const count = new Int32Array(nActs);
    for (let s = 0; s < n; s++) count[where[s]]++;
    // y: walk pairs in the same order they were created
    let col = 0;
    // x columns come first, in student-major order
    for (let s = 0; s < n; s++) for (let a = 0; a < nActs; a++) if (x[s][a] >= 0) col++;
    for (const { s, q } of pairOf.values()) {
      for (let a = 0; a < nActs; a++) {
        if (x[s][a] < 0 || x[q][a] < 0) continue;
        v[col++] = where[s] === a && where[q] === a ? 1 : 0;
      }
    }
    for (let a = 0; a < nActs; a++) {
      const min = activities[a].minSize || 0;
      const name = activities[a].activity;
      const needOpen = min > 0 || closedPenalty > 0 || forceOpen.has(name) || forceClosed.has(name);
      if (needOpen) v[col++] = count[a] > 0 ? 1 : 0;
    }
    if (noPeer) {
      for (let s = 0; s < n; s++) {
        if (listsAnyPeer[s] === 2 || peerMatchCols[s].length === 0) continue;
        const matched = peerMatchCols[s].some((c) => v[c] > 0.5);
        v[col++] = matched ? 0 : 1;
      }
    }
    if (T > 0 && lowP > 0) {
      for (let s = 0; s < n; s++) {
        let minBase = selfConst[s];
        let minAct = Infinity;
        for (let a = 0; a < nActs; a++) if (x[s][a] >= 0) minAct = Math.min(minAct, baseWeight(s, a));
        minBase += minAct === Infinity ? 0 : minAct;
        for (const { w } of baseTerms[s]) if (w < 0) minBase += w;
        if (minBase >= T) continue;
        let base = selfConst[s] + baseWeight(s, where[s]);
        for (const { col: c, w } of baseTerms[s]) base += w * v[c];
        v[col++] = base < T ? 1 : 0;
      }
    }
    return col === numCols ? v : null;
  };

  return {
    model,
    decode,
    encode,
    stats: { students: n, placements: cost.length, pairs: pairCount },
  };
};
