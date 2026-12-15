/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): debug view of the dependency map on replayed cases; remove with its call site.

import type { Logger } from '@kbn/core/server';
import type {
  DependencyGraph,
  DependencyGraphEdge,
  IDependencyMap,
} from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';
import { getErrorMessage } from '../../lib/errors/get_error_message';
import { joinKey } from '../../lib/dependency_map/constants';
import { getWeakestRead } from '../../lib/dependency_map/get_weakest_read';
import { getNodes } from '../../lib/triage/joins/get_nodes';
import { resolveNodes } from './resolve_nodes';

const REPLAY_DEPENDENCY_DEPTH = 3;

/** One graph over the graphs of several services: edges once each, the weakest coverage. */
const mergeGraphs = (graphs: DependencyGraph[]): DependencyGraph => {
  if (graphs.length === 1) {
    return graphs[0];
  }
  const edges = new Map<string, DependencyGraphEdge>();
  for (const edge of graphs.flatMap((graph) => graph.edges)) {
    edges.set(joinKey(edge.kind, edge.source, edge.target), edge);
  }
  const weakest = getWeakestRead(graphs) ?? graphs[0];
  const omitted = graphs.reduce((sum, graph) => sum + (graph.omitted_edges ?? 0), 0);
  return {
    root: graphs.map(({ root }) => root).join(', '),
    edges: [...edges.values()],
    ...(omitted > 0 ? { omitted_edges: omitted } : {}),
    coverage: weakest.coverage,
    ...(weakest.reason ? { reason: weakest.reason } : {}),
    in_topology: graphs.some(({ in_topology: inTopology }) => inTopology !== false),
  };
};

/**
 * Graph per signal, in order. A signal about a service has its service's graph; one about its
 * source has one graph over the services its knowledge indicator links. A signal with no source or
 * no service, or whose every read failed, has none.
 */
export const readReplayedDependencies = async ({
  signals,
  dependencyMap,
  logger,
}: {
  signals: DetectionSignal[];
  dependencyMap: IDependencyMap;
  logger: Logger;
}): Promise<Array<DependencyGraph | undefined>> => {
  // The same nodes join scoring uses: a linked id the topology lacks is no node.
  const linked = await resolveNodes({ signals, dependencyMap, logger });
  return Promise.all(
    signals.map(async ({ data, group_hash: groupHash }) => {
      const { source_id: sourceId } = data;
      const nodes = getNodes({ entity: data.entity, nodes: linked.get(groupHash) });
      if (!sourceId || nodes.length === 0) {
        return undefined;
      }
      const reads = await Promise.all(
        nodes.map(async (node) => {
          try {
            return await dependencyMap.neighborhoodOf({
              service: node,
              sourceId,
              depth: REPLAY_DEPENDENCY_DEPTH,
            });
          } catch (error) {
            logger.warn(
              `Could not read the dependencies of "${node}" in source ${sourceId}: ${getErrorMessage(error)}`
            );
            return undefined;
          }
        })
      );
      const graphs = reads.filter((graph): graph is DependencyGraph => graph !== undefined);
      return graphs.length > 0 ? mergeGraphs(graphs) : undefined;
    })
  );
};
