/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DependencyCoverage,
  DependencyEdge,
  DependencyEdges,
  IDependencyMap,
} from '../../../../common/dependency_map';
import type { JoinDependencies, JoinEvent, JoinSignal } from '../../../../common/join_candidates';
import { joinKey } from '../../dependency_map/constants';
import { getNodes } from './get_nodes';

/** Higher is weaker. */
const COVERAGE_WEAKNESS: Readonly<Record<DependencyCoverage, number>> = {
  complete: 0,
  partial: 1,
  unavailable: 2,
};

/**
 * Reads what `scoreJoinCandidates` needs of the dependency map: the edges of the signal's nodes,
 * of the nodes of the open events' members in the signal's source, and of the signal's own
 * targets. The target reads are what make a shared target's fan-in real, so a hub such as a queue
 * looks as big as it is. `coverage` is the weakest of the reads, and `reason` is the first
 * non-complete read's, so one partial read never reads as `complete`. `in_topology` is whether any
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
  const weakest = reads.reduce((worst, read) =>
    COVERAGE_WEAKNESS[read.coverage] > COVERAGE_WEAKNESS[worst.coverage] ? read : worst
  );
  const reason = reads.find(({ coverage, reason: why }) => coverage !== 'complete' && why)?.reason;

  return {
    edges: [...edges.values()],
    coverage: weakest.coverage,
    ...(reason ? { reason } : {}),
    ...(inTopology !== undefined ? { in_topology: inTopology } : {}),
  };
};
