import { FamilyClusters } from "./scheduler/hillclimbing/clusterSchedules";

export type ActivityPreference = {
  activity: string;
  weight: number;
  /** Position on the student's own form (1 = first choice). Absent for
   * weights added by Universal / Group preferences. Display only. */
  rank?: number;
};
export type PeerPreference = {
  peer: string;
  weight: number;
};
export type StudentPreferences = {
  identifier: string;
  activity: ActivityPreference[];
  peer: PeerPreference[];
  /** Placed by hand (the Preferences "override" column): the student must be
   * in this activity. Scored by their real preferences; any schedule that
   * puts them elsewhere takes FIXED_PLACEMENT_PENALTY. */
  fixed?: string;
};
export type Activity = {
  activity: string;
  capacity: number;
  minSize?: number; // Minimum number of students required (defaults to 0)
};
export type Assignment = {
  activity: string;
  student: string;
};

export type Schedule = Assignment[];

export type ScheduleInfo = {
  schedule: Schedule;
  score: number;
  alg: string;
  invalid: string | null;
  generation: number;
  id: string;
};

export type ScoringOptions = {
  mutualPeerMultiplier: number;
  nonMutualPeerMultiplier: number;
  noPeerPenalty: number;
  noActivityPenalty: number;
  lowScoreThreshold: number;
  lowScorePenalty: number;
  closedActivityPenalty: number; // Penalty per activity that has 0 students or is below minSize
};

export const DEFAULT_SCORING_OPTIONS: ScoringOptions = {
  mutualPeerMultiplier: 1,
  nonMutualPeerMultiplier: 0.5,
  noPeerPenalty: 0,
  noActivityPenalty: 0,
  lowScoreThreshold: 0,
  lowScorePenalty: 0,
  closedActivityPenalty: 0,
};

export type PreferenceMode = "activities-and-peers" | "peer-only";

export type PreferenceData = {
  studentPreferences: StudentPreferences[];
  activities: Activity[];
  preferenceMode: PreferenceMode;
  scoringOptions: ScoringOptions;
  warnings?: string[];
};

export type WorkerMessage = {
  complete?: boolean;
  type:
    | "improved"
    | "doneImproving"
    | "error"
    | "stopped"
    | "generated"
    | "evolved"
    | "started"
    | "clustered"
    | "solverProgress"
    | "solverDone";
  /** Solver: best score found so far, and proven ceiling. */
  best?: number;
  bound?: number;
  seconds?: number;
  usedForbidden?: boolean;
  map?: FamilyClusters;
  clusters?: ClusterInfo[];
  message: string;
  schedule?: ScheduleInfo;
  population?: ScheduleInfo[];
  count?: number;
  total?: number;
};

export type ClusterInfo = {
  reference: string;
  set: Set<Schedule>;
  infoSet: Set<ScheduleInfo>;
  avgScore: Number;
  bestScore: Number;
  bestSchedule: ScheduleInfo;
  name: string;
};
