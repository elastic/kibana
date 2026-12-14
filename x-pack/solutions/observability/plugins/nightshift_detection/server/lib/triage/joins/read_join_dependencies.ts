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

/** Higher is weaker. */
const COVERAGE_WEAKNESS: Readonly<Record<DependencyCoverage, number>> = {
  complete: 0,
  partial: 1,
  unavailable: 2,
};

/**
 * Reads what `scoreJoinCandidates` needs of the dependency map: the edges of the signal's service,
 * of the services of the open events' members in the signal's source, and of the signal's own
 * targets. The target reads are what make a shared target's fan-in real, so a hub such as a queue
 * looks as big as it is. `coverage` is the weakest of the reads, and `reason` is the first
 * non-complete read's, so one partial read never reads as `complete`. `in_topology` is the signal's
 * own service. A signal that is not about a service reads nothing and returns `undefined`.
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
  const { source_id: sourceId, entity } = signal;
  if (entity.type !== 'service') {
    return undefined;
  }

  const own = await map.edgesOf({ service: entity.name, sourceId });
  const targets = own.edges
    .filter(({ source }) => source === entity.name)
    .map(({ target }) => target);
  const memberServices = openEvents
    .flatMap(({ members }) => members)
    .filter(({ source_id: memberSource, entity: member }) => {
      return memberSource === sourceId && member.type === 'service';
    })
    .map(({ entity: member }) => member.name);
  const others = [...new Set([...targets, ...memberServices])].filter(
    (service) => service !== entity.name
  );
  const reads: DependencyEdges[] = [
    own,
    ...(await Promise.all(others.map((service) => map.edgesOf({ service, sourceId })))),
  ];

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
    ...(own.in_topology !== undefined ? { in_topology: own.in_topology } : {}),
  };
};
