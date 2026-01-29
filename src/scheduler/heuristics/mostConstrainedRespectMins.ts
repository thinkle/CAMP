import { assignFindAFriend } from "./findAFriendHeuristic";
import { assignByMostConstrained } from "./mostConstrainedHeuristic";
import { assignMutualPeersFirst } from "./mutualPeerFirstHeuristic";
import { assignByPeer } from "./peerFirstHeuristic";
import { withRespectMins } from "./respectMinsWrapper";

export const assignByMostConstrainedRespectMins = withRespectMins(
  assignByMostConstrained
);

export const assignByPeerFirstRespectMins = withRespectMins(assignByPeer);

export const assignMutualPeerFirstRespectMins = withRespectMins(
  assignMutualPeersFirst
);

export const assignFindAFriendRespectMins = withRespectMins(assignFindAFriend);
