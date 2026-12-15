import { improveSchedule } from "../scheduler";
import { createCrosses } from "../scheduler/hillclimbing/evolveSchedules";
import { generate } from "../scheduler/hillclimbing/generator";
import { mergeSchedules } from "../scheduler/hillclimbing/mergeSchedules";
import { createScheduleInfo } from "../scheduler/hillclimbing/scheduleInfo";
import { healMinimumSize } from "../scheduler/utils/healMinimumSize";
import { repairSchedule } from "../scheduler/hillclimbing/repairSchedule";
import {
  buildClusterInfoList,
  mapFamilyClusters,
} from "../scheduler/hillclimbing/clusterSchedules";

import type {
  Schedule,
  Activity,
  StudentPreferences,
  ScheduleInfo,
  WorkerMessage,
  ScoringOptions,
} from "../types";
import { DEFAULT_SCORING_OPTIONS } from "../types";
import highsLoader from "highs";
import { solveBest } from "../scheduler/ilp/solveBest";
import {
  MinimumSizeError,
  CapacityError,
} from "../scheduler/scoring/scoreSchedule";

let running;

const postMessage = (message: WorkerMessage) => {
  self.postMessage(message);
};

const logCapacityDiagnostics = (
  label: string,
  schedule: Schedule,
  activities: Activity[]
) => {
  const totalCapacity = activities.reduce((sum, a) => sum + a.capacity, 0);
  const activityCounts = new Map<string, number>();
  for (const { activity } of activities) {
    activityCounts.set(activity, 0);
  }
  for (const { activity } of schedule) {
    activityCounts.set(activity, (activityCounts.get(activity) || 0) + 1);
  }
  const overbooked = activities
    .map((a) => ({
      activity: a.activity,
      count: activityCounts.get(a.activity) || 0,
      capacity: a.capacity,
    }))
    .filter((a) => a.count > a.capacity)
    .sort((a, b) => b.count - b.capacity - (a.count - a.capacity))
    .slice(0, 10);
  console.log(label, {
    students: schedule.length,
    totalCapacity,
    overbooked,
  });
};

const stop = () => {
  running = false;
};

async function tick() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function improveForever(
  schedule: ScheduleInfo,
  prefs: StudentPreferences[],
  activities: Activity[],
  scoringOptions: ScoringOptions,
  stopAfter = 10,
  existingSet: Set<string> | null
) {
  postMessage({
    type: "started",
    message: `Started improving schedule (${schedule.score})`,
  });
  running = true;
  let rounds = 0;
  let startingScore = schedule.score;
  while (running && (!stopAfter || rounds < stopAfter)) {
    rounds++;
    try {
      let improved = improveSchedule(
        schedule.schedule,
        prefs,
        activities,
        undefined,
        scoringOptions
      );
      let alg = "";
      if (schedule.alg.endsWith("improve")) {
        alg = schedule.alg;
      } else {
        alg = schedule.alg + "improve";
      }
      let candidateSchedule = improved;
      let improvedInfo = createScheduleInfo(
        candidateSchedule,
        prefs,
        activities,
        schedule.alg,
        schedule.generation + 1,
        scoringOptions
      );
      if (improvedInfo.invalid) {
        if (improvedInfo.invalid === CapacityError) {
          try {
            const repaired = repairSchedule(candidateSchedule, prefs, activities);
            candidateSchedule = repaired;
            improvedInfo = createScheduleInfo(
              candidateSchedule,
              prefs,
              activities,
              schedule.alg + " (repaired)",
              schedule.generation + 1,
              scoringOptions
            );
          } catch (err) {
            // Fall through to invalid handling below.
          }
        }
        if (improvedInfo.invalid === MinimumSizeError) {
          const healed = healMinimumSize(candidateSchedule, prefs, activities);
          if (healed) {
            candidateSchedule = healed;
            improvedInfo = createScheduleInfo(
              candidateSchedule,
              prefs,
              activities,
              schedule.alg + " (healed)",
              schedule.generation + 1,
              scoringOptions
            );
          }
        }

        if (improvedInfo.invalid) {
          console.log(
            "Worker stopping - improved schedule is invalid:",
            improvedInfo.invalid
          );
          if (improvedInfo.invalid === CapacityError) {
            logCapacityDiagnostics(
              "Worker capacity diagnostics (improve)",
              candidateSchedule,
              activities
            );
          }
          postMessage({
            type: "doneImproving",
            complete: true,
            message: `Stopped - improvement would create invalid schedule: ${improvedInfo.invalid}`,
          });
          return;
        }
      }
      if (improvedInfo.score > schedule.score) {
        schedule = improvedInfo;
        if (existingSet && existingSet.has(improvedInfo.id)) {
          console.log("Worker ignoring dup");
          continue;
        } else {
          console.log(
            "worker: Improved schedule",
            improvedInfo.score,
            improvedInfo
          );
          postMessage({
            type: "improved",
            schedule: improvedInfo,
            message: `Improved by ${improvedInfo.score - startingScore}`,
          });
        }
      } else {
        postMessage({
          type: "doneImproving",
          complete: true,
          message: `No further improvements (+${
            improvedInfo.score - startingScore
          } total)`,
        });
        return;
      }
      await tick();
    } catch (err) {
      postMessage({ type: "error", message: err.message, complete: true });
      running = false;
    }
  }
  postMessage({
    type: running ? "doneImproving" : "stopped",
    complete: true,
    message: "Stopped after " + rounds + " rounds",
  });
}

async function generateStarters(
  prefs: StudentPreferences[],
  activities: Activity[],
  rounds: number,
  algs: string[],
  scoringOptions: ScoringOptions
) {
  postMessage({ type: "started", message: "Started generating schedules" });
  running = true;
  let i = 0;
  for (let scheduleInfo of generate(
    prefs,
    activities,
    rounds,
    algs,
    scoringOptions
  )) {
    i++;
    postMessage({
      type: "generated",
      schedule: scheduleInfo,
      message: `Generated schedule ${i}`,
    });
    await tick();
    if (!running) {
      postMessage({
        type: "stopped",
        message: `Interrupted after generating ${i} schedules`,
        complete: true,
      });
      return;
    }
  }

  postMessage({
    type: "stopped",
    message: `Generated ${i} schedules.`,
    complete: true,
  });
}

async function evolveGenerations(
  population: ScheduleInfo[],
  prefs: StudentPreferences[],
  activities: Activity[],
  rounds: number | null,
  existingSet: Set<string> | null,
  scoringOptions: ScoringOptions
) {
  running = true;
  postMessage({
    type: "started",
    message: "Started evolving schedules",
    count: 0,
    total: rounds,
  });
  console.log(
    "worker: evolveGenerations",
    population,
    prefs,
    activities,
    rounds
  );
  let n = 0;
  while (running && (!rounds || n < rounds)) {
    let nextGen = [];
    for (let offspring of createCrosses(
      population,
      prefs,
      activities,
      10,
      existingSet,
      scoringOptions
    )) {
      nextGen.push(offspring);
      postMessage({
        type: "evolved",
        message: "Evolved schedule",
        schedule: offspring,
        count: n,
        total: rounds,
      });
      await tick();
      if (!running) {
        postMessage({
          type: "stopped",
          message: "Evolution interrupted",
          complete: true,
        });
        return;
      }
    }
    population = selectSurvivors(nextGen, population.length);
    await tick();
    n++;
  }

  postMessage({
    type: "stopped",
    message: `Done evolving, final population ${population.length}`,
    population,
    complete: true,
    count: n,
    total: rounds,
  });
}

// ---- Find best (integer-programming solver) ----
// The solver (HiGHS, compiled to WebAssembly) is ~4MB, so we only download it
// the first time someone clicks "Find best", not every time a worker starts.
// The solve itself blocks this worker, so the page stops it by terminating
// the worker; every better schedule is posted as soon as it is found, so
// nothing is lost.
const HIGHS_VERSION = "1.16.0";
let highsPromise: Promise<any> | null = null;
const loadHighs = () => {
  if (!highsPromise) {
    // Must match the installed "highs" package version (package.json).
    const url = `https://cdn.jsdelivr.net/npm/highs@${HIGHS_VERSION}/build/highs.wasm`;
    highsPromise = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Could not download the solver (${r.status} from ${url})`);
        return r.arrayBuffer();
      })
      // highs 1.16's loader ignores its documented `wasmBinary` option, but
      // honours Emscripten's instantiateWasm hook, so hand it the module here.
      .then(
        (bytes) =>
          new Promise((resolve, reject) => {
            highsLoader({
              instantiateWasm: (
                imports: WebAssembly.Imports,
                done: (i: WebAssembly.Instance) => void,
              ) => {
                WebAssembly.instantiate(bytes, imports).then((r) => done(r.instance), reject);
                return {};
              },
            } as any).then(resolve, reject);
          }),
      )
      .catch((e) => {
        highsPromise = null; // let the next click try again
        throw e;
      });
  }
  return highsPromise;
};

async function findBest(
  prefs: StudentPreferences[],
  activities: Activity[],
  scoringOptions: ScoringOptions,
  options: {
    start?: Schedule;
    timeLimitSeconds?: number;
    forceOpen?: string[];
    forceClosed?: string[];
  },
) {
  postMessage({ type: "started", message: "Loading the solver..." });
  const highs = await loadHighs();
  postMessage({ type: "started", message: "Building the model..." });
  let last = -Infinity;
  const result = solveBest(highs, prefs, activities, scoringOptions, {
    ...options,
    onProgress: (p) =>
      postMessage({
        type: "solverProgress",
        message: "Searching",
        best: p.best,
        bound: p.bound,
        seconds: p.seconds,
      }),
    onImproved: (schedule) => {
      const info = createScheduleInfo(schedule, prefs, activities, "Find best (solver)", 0, scoringOptions);
      if (info.score <= last) return;
      last = info.score;
      postMessage({ type: "improved", message: `Solver found ${info.score}`, schedule: info });
    },
  });
  let schedule: ScheduleInfo | undefined;
  if (result.schedule) {
    schedule = createScheduleInfo(result.schedule, prefs, activities, "Find best (solver)", 0, scoringOptions);
  }
  postMessage({
    type: "solverDone",
    complete: true,
    message: result.status,
    schedule,
    best: schedule?.score,
    bound: result.bound,
    seconds: result.seconds,
    usedForbidden: result.usedForbidden,
  });
}

function selectSurvivors(offspring: ScheduleInfo[], targetSize: number) {
  offspring.sort((a, b) => b.score - a.score); // sort from best to worst
  return offspring.slice(0, targetSize);
}
self.onmessage = (e) => {
  const { type, payload } = e.data; // Extract the message type and payload
  running = true; // Ensure the worker is ready to run on every new message
  const scoringOptions: ScoringOptions =
    (payload && payload.scoringOptions) || DEFAULT_SCORING_OPTIONS;

  try {
    switch (type) {
      case "improve":
        // Improve a schedule
        improveForever(
          payload.schedule,
          payload.prefs,
          payload.activities,
          scoringOptions,
          payload.stopAfter,
          payload.existingSet
        );
        break;

      case "generate":
        // Generate starter schedules
        generateStarters(
          payload.prefs,
          payload.activities,
          payload.rounds,
          payload.algs,
          scoringOptions
        );
        break;

      case "evolve":
        // Evolve a generation of schedules
        evolveGenerations(
          payload.population,
          payload.prefs,
          payload.activities,
          payload.rounds,
          payload.existingSet,
          scoringOptions
        );
        break;

      case "cluster":
        // Cluster schedules
        postMessage({
          type: "started",
          message: "Started clustering schedules",
        });
        let map = mapFamilyClusters(
          payload.threshold,
          payload.schedules,
          payload.clusters,
          payload.referenceSchedules || []
        );
        postMessage({
          type: "clustered",
          map,
          complete: true,
          message: "Done clustering schedules",
        });
        break;

      case "optimize":
        findBest(payload.prefs, payload.activities, scoringOptions, payload.options || {}).catch(
          (err) =>
            postMessage({
              type: "error",
              message: err instanceof Error ? err.message : String(err),
              complete: true,
            }),
        );
        break;

      case "stop":
        // Stop the current process
        stop();
        break;

      default:
        postMessage({ type: "error", message: `Unknown type: ${type}` });
    }
  } catch (err) {
    // Catch any errors and send back to the main thread

    postMessage({ type: "error", message: err.message, complete: true });
  }
};
