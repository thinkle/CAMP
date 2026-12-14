/** Names shared by manual Build buttons and automatic search progress/history. */
export const SEARCH_ACTIONS = {
  generate: "Generate Schedules",
  cluster: "Find Clusters",
  smattering: "Evolve Some Schedules",
  unexplored: "Evolve Unexplored Cluster",
  crossbreed: "Crossbreed Small Clusters",
} as const;

export type SearchAction = keyof typeof SEARCH_ACTIONS;

/** What automatic search shows while an action is running ("Generating…"). */
export const SEARCH_PROGRESS: Record<SearchAction, { verb: string; detail?: string }> = {
  generate: { verb: "Generating" },
  cluster: { verb: "Categorizing" },
  smattering: { verb: "Evolving", detail: "top schedules" },
  unexplored: { verb: "Evolving", detail: "an unexplored cluster" },
  crossbreed: { verb: "Evolving", detail: "crossbreeding small clusters" },
};
