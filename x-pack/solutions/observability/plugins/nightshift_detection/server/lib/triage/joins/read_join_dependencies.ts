/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DependencyEdge,
  DependencyEdges,
  IDependencyMap,
} from '../../../../common/dependency_map';
import type { JoinDependencies, JoinEvent, JoinSignal } from '../../../../common/join_candidates';
import { joinKey } from '../../dependency_map/constants';
import { getWeakestRead } from '../../dependency_map/get_weakest_read';
import { getNodes } from './get_nodes';

/**
 * Reads what `scoreJoinCandidates` needs of the dependency map: the edges of the signal's nodes,
 * of the nodes of the open events' members in the signal's source, and of the signal's own
 * targets. The target reads are what make a shared target's fan-in real, so a hub such as a queue
 * looks as big as it is. `coverage` and `reason` are the weakest read's, so one partial read never
 * reads as `complete`. `in_topology` is whether any
 * of the signal's own nodes is in the topology. A signal that names no node reads nothing and
 * returns `undefined`.
 */
export const readJoinDependencies = async ({
  map,
  signal,
  openEvents,
}: {
  map: IDependencyMap;
  signal: JoinSignal;
  openEvents: readonly JoinEvent[];
}): Promise<JoinDependencies | undefined> => {
  const { source_id: sourceId } = signal;
  const signalNodes = getNodes(signal);
  if (signalNodes.length === 0) {
    return undefined;
  }

  // `edgesOf` names the node it reads `service`; the topology does not say what a node is.
  const own = await Promise.all(
    signalNodes.map((node) => map.edgesOf({ service: node, sourceId }))
  );
  const targets = own
    .flatMap(({ edges: read }) => read)
    .filter(({ source }) => signalNodes.includes(source))
    .map(({ target }) => target);
  const memberNodes = openEvents
    .flatMap(({ members }) => members)
    .filter(({ source_id: memberSource }) => memberSource === sourceId)
    .flatMap((member) => getNodes(member));
  const others = [...new Set([...targets, ...memberNodes])].filter(
    (node) => !signalNodes.includes(node)
  );
  const reads: DependencyEdges[] = [
    ...own,
    ...(await Promise.all(others.map((node) => map.edgesOf({ service: node, sourceId })))),
  ];
  const ownKnown = own.filter(({ in_topology: inTopology }) => inTopology !== undefined);
  const inTopology =
    ownKnown.length === 0 ? undefined : ownKnown.some((read) => read.in_topology === true);

  const edges = new Map<string, DependencyEdge>();
  for (const edge of reads.flatMap((read) => read.edges)) {
    edges.set(joinKey(edge.kind, edge.source, edge.target), edge);
  }
  const weakest = getWeakestRead(reads);
  if (!weakest) {
    return undefined;
  }

  return {
    edges: [...edges.values()],
    coverage: weakest.coverage,
    ...(weakest.reason ? { reason: weakest.reason } : {}),
    ...(inTopology !== undefined ? { in_topology: inTopology } : {}),
  };
};
