import type { ScheduleInfo, ClusterInfo } from "../../types";

/**
 * Select a smattering of top schedules plus some random ones
 */
export function selectSmatteringOfTopSchedules(
  schedules: ScheduleInfo[],
): ScheduleInfo[] {
  if (schedules.length <= 2) return [];
  const sortedSchedules = [...schedules].sort((a, b) => b.score - a.score);
  const topCount = Math.min(
    Math.max(5, Math.ceil(sortedSchedules.length * 0.1)),
    sortedSchedules.length,
  );
  const randomCount = Math.min(5, sortedSchedules.length - topCount);
  const selection = sortedSchedules.slice(0, topCount);
  const remaining = sortedSchedules.slice(topCount);
  while (selection.length < topCount + randomCount && remaining.length) {
    const index = Math.floor(Math.random() * remaining.length);
    selection.push(remaining[index]);
    remaining.splice(index, 1);
  }
  return selection;
}

/**
 * Select an unexplored cluster (smallest cluster with >1 members)
 */
export function selectUnexploredCluster(
  clusters: ClusterInfo[],
): ScheduleInfo[] {
  if (!clusters.length) return [];

  // Sort clusters by size (ascending) to prioritize less explored clusters
  let sortedClusters = clusters
    .filter((c) => c.set.size > 1) // Ensure it has at least 1 other member
    .sort((a, b) => a.set.size - b.set.size);

  if (!sortedClusters.length) return [];

  let clusterToEvolve = sortedClusters[0]; // Pick the smallest unexplored cluster
  console.log(
    `Selecting unexplored cluster with ${clusterToEvolve.set.size} schedules`,
  );
  return Array.from(clusterToEvolve.infoSet);
}

/**
 * Select schedules from small clusters for crossbreeding
 */
export function selectSmallClustersForCrossbreeding(
  clusters: ClusterInfo[],
  numClusters: number = 5,
): ScheduleInfo[] {
  if (clusters.length < 2) return [];

  // Identify clusters with small size (<= 3 schedules)
  let smallClusters = clusters.filter((c) => c.set.size <= 3);

  // If we don't have enough small clusters, take the smallest 8 clusters and pick `numClusters` randomly
  if (smallClusters.length < numClusters) {
    let smallestClusters = clusters
      .sort((a, b) => a.set.size - b.set.size) // Sort by size ascending
      .slice(0, numClusters * 2); // Take smallest numClusters * 2

    if (smallestClusters.length < 2) return []; // Still need at least 2 clusters

    smallClusters = smallestClusters
      .sort(() => Math.random() - 0.5)
      .slice(0, numClusters);
  } else {
    // Pick `numClusters` random small clusters
    smallClusters = smallClusters
      .sort(() => Math.random() - 0.5)
      .slice(0, numClusters);
  }

  let schedulesToCross = new Set<ScheduleInfo>();

  // Include the best schedule from each cluster
  smallClusters.forEach((cluster) => {
    if (cluster.bestSchedule) schedulesToCross.add(cluster.bestSchedule);
  });

  // Select up to 2 additional random schedules per cluster (if available)
  const selectRandomSchedules = (cluster: (typeof smallClusters)[0]) => {
    let remainingSchedules = Array.from(cluster.infoSet).filter(
      (s) => s !== cluster.bestSchedule,
    );
    while (
      remainingSchedules.length &&
      schedulesToCross.size < numClusters * 3
    ) {
      let randomIndex = Math.floor(Math.random() * remainingSchedules.length);
      schedulesToCross.add(remainingSchedules[randomIndex]);
      remainingSchedules.splice(randomIndex, 1);
    }
  };

  smallClusters.forEach(selectRandomSchedules);

  console.log(
    `Selecting ${schedulesToCross.size} schedules from ${smallClusters.length} small clusters for crossbreeding`,
  );

  return Array.from(schedulesToCross);
}
