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
 * Reads the edges `scoreJoinCandidates` needs: of the signal's nodes, of the open events' member
 * nodes in its source, and of its targets (which make a hub's fan-in real). Coverage and reason
 * are the weakest read's.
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
