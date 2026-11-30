/** Names shared by manual Build buttons and automatic search progress/history. */
export const SEARCH_ACTIONS = {
  generate: "Generate Schedules",
  cluster: "Find Clusters",
  smattering: "Evolve Some Schedules",
  unexplored: "Evolve Unexplored Cluster",
  crossbreed: "Crossbreed Small Clusters",
} as const;

export type SearchAction = keyof typeof SEARCH_ACTIONS;
