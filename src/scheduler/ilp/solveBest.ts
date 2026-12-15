import type { Highs } from "highs";
import type {
  Activity,
  Schedule,
  ScoringOptions,
  StudentPreferences,
} from "../../types";
import { buildModel, type IlpOptions } from "./buildModel";

export type SolveProgress = {
  /** Best schedule score found so far (solver's view). */
  best?: number;
  /** Proven ceiling: no schedule can score above this. */
  bound?: number;
  seconds: number;
};

export type SolveBestOptions = IlpOptions & {
  timeLimitSeconds?: number;
  /** Optional starting schedule (e.g. the current best); helps the solver. */
  start?: Schedule;
  onProgress?: (p: SolveProgress) => void;
  /** Called with each better schedule the solver finds. */
  onImproved?: (schedule: Schedule, objective: number) => void;
  /** Checked during the solve; return true to stop early. */
  shouldStop?: () => boolean;
};

export type SolveBestResult = {
  schedule: Schedule | null;
  status: "optimal" | "timeLimit" | "stopped" | "infeasible" | "other";
  objective?: number;
  bound?: number;
  seconds: number;
  /** True if placements at or below forbidBelow had to be allowed back in. */
  usedForbidden: boolean;
  stats: { students: number; placements: number; pairs: number };
};

const DEFAULT_FORBID = -10000;

export const solveBest = (
  highs: Highs,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoring: ScoringOptions,
  options: SolveBestOptions = {},
): SolveBestResult => {
  const first = runOnce(highs, studentPreferences, activities, scoring, {
    forbidBelow: DEFAULT_FORBID,
    ...options,
  });
  if (first.status !== "infeasible" || options.forbidBelow !== undefined) {
    return { ...first, usedForbidden: false };
  }
  // Leaving out the "never" placements made it impossible; let them back in.
  const second = runOnce(highs, studentPreferences, activities, scoring, {
    ...options,
    forbidBelow: -Infinity,
  });
  return { ...second, usedForbidden: true };
};

const runOnce = (
  highs: Highs,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoring: ScoringOptions,
  options: SolveBestOptions,
): Omit<SolveBestResult, "usedForbidden"> => {
  const t0 = Date.now();
  const built = buildModel(studentPreferences, activities, scoring, options);
  const { model } = built;
  const C = highs.constants;
  const m = highs.createModel();
  try {
    m.passModel({
      numCols: model.numCols,
      numRows: model.numRows,
      sense: C.objectiveSense.maximize,
      offset: model.offset,
      colCost: model.colCost,
      colLower: model.colLower,
      colUpper: model.colUpper,
      rowLower: model.rowLower,
      rowUpper: model.rowUpper,
      matrix: model.matrix,
      integrality: model.integrality as any,
    });
    m.options.set({ output_flag: false, mip_rel_gap: 0 });
    // No limit unless asked: it runs until it proves the best or is stopped.
    if (options.timeLimitSeconds) m.options.set("time_limit", options.timeLimitSeconds);
    if (options.start) {
      const v = built.encode(options.start);
      if (v) {
        try {
          m.setSolution({ colValue: v });
        } catch (e) {
          // A rejected start only costs speed; the solve still runs.
          console.warn("Solver did not accept the starting schedule:", e);
        }
      }
    }

    let lastProgress = 0;
    let stopped = false;
    const report = (d: any) => {
      const now = Date.now();
      if (now - lastProgress < 250) return;
      lastProgress = now;
      options.onProgress?.({
        best: finite(d.mip_primal_bound),
        bound: finite(d.mip_dual_bound),
        seconds: (now - t0) / 1000,
      });
    };
    const ct = C.callbackType;
    const result = m.run({
      [ct.mipImprovingSolution]: (ev: any) => {
        const sol = ev.data.mip_solution;
        if (sol && options.onImproved) {
          options.onImproved(built.decode(sol), ev.data.objective_function_value);
        }
        report(ev.data);
      },
      [ct.mipLogging]: (ev: any) => report(ev.data),
      [ct.mipInterrupt]: (ev: any) => {
        report(ev.data);
        if (options.shouldStop?.()) {
          stopped = true;
          ev.interrupt();
        }
      },
    } as any);

    const ms = C.modelStatus;
    const code = result.modelStatus;
    const status: SolveBestResult["status"] =
      code === ms.optimal
        ? "optimal"
        : code === ms.infeasible
          ? "infeasible"
          : stopped || code === ms.interrupted
            ? "stopped"
            : code === ms.timeLimit
              ? "timeLimit"
              : "other";
    let schedule: Schedule | null = null;
    let objective: number | undefined;
    if (status !== "infeasible") {
      try {
        schedule = built.decode(m.getSolution().colValue);
        objective = m.getObjectiveValue();
      } catch (e) {
        // No solution available (e.g. stopped before finding one).
        schedule = null;
      }
    }
    const bound = finite(m.info.get("mip_dual_bound") as number);
    return {
      schedule,
      status,
      objective,
      bound,
      seconds: (Date.now() - t0) / 1000,
      stats: built.stats,
    };
  } finally {
    m.dispose();
  }
};

const finite = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e20 ? v : undefined;
