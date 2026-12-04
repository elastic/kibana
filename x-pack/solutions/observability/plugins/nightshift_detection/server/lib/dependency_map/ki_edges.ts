/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isTopologyServiceSubtype,
  type TopologySnapshotProperties,
} from '@kbn/significant-events-schema';
import type { DependencyEdgeDraft } from '../../../common/dependency_map';
import { joinKey } from './constants';

/** The parts of a topology snapshot the `ki` edges read. */
export type KiTopology = Pick<TopologySnapshotProperties, 'nodes' | 'edges' | 'truncated'>;

/** The `ki` edges of a source, what was left out, and whether its topology may have been cut. */
export interface KiEdgesResult {
  edges: DependencyEdgeDraft[];
  /** The names of the topology's service nodes, with or without an edge. */
  services: string[];
  truncated: boolean;
  /** Dependencies skipped because an end is unmatched or is not a service. */
  skippedDependencies: number;
  /**
   * The topology has named nodes and dependencies but no node of the subtype `service`. That is
   * more likely a subtype this code does not know than a source without services, so an empty
   * result must not read as "no dependencies".
   */
  noServiceNodes: boolean;
  /**
   * The topology has no node at all, as before the knowledge indicators of the source were
   * generated. An empty result then must not read as "no dependencies" either.
   */
  emptyTopology: boolean;
}

/**
 * The `ki` edges of a source, from its topology snapshot, directed from the dependency's source to
 * its target. A node is a service when it has a `name` and the subtype `service` (any case), the one the
 * feature extraction prompt gives a logical service; databases, queues, caches and the like carry
 * their own and are skipped. The snapshot has already matched each dependency's endpoints to nodes
 * by slug, name or technology; an endpoint it could not match, or matched to a node that is not a
 * service, drops the edge and is counted. Nothing reads the logs yet, so no edge is
 * `corroborated`. `truncated` is the snapshot's own.
 */
export const buildKiEdges = ({ topology }: { topology: KiTopology }): KiEdgesResult => {
  const nameByNodeId = new Map<string, string>();
  let namedNodes = 0;
  for (const { node_id: nodeId, name, subtype } of topology.nodes) {
    if (!name) {
      continue;
    }
    namedNodes += 1;
    if (isTopologyServiceSubtype(subtype)) {
      nameByNodeId.set(nodeId, name);
    }
  }

  const edges = new Map<string, DependencyEdgeDraft>();
  let dependencies = 0;
  let skippedDependencies = 0;
  for (const { variants } of topology.edges) {
    for (const { source_node_id: sourceNodeId, target_node_id: targetNodeId } of variants) {
      dependencies += 1;
      const source = sourceNodeId === null ? undefined : nameByNodeId.get(sourceNodeId);
      const target = targetNodeId === null ? undefined : nameByNodeId.get(targetNodeId);
      if (!source || !target) {
        skippedDependencies += 1;
        continue;
      }
      if (source === target) {
        continue;
      }
      const key = joinKey(source, target);
      if (!edges.has(key)) {
        edges.set(key, { source, target, kind: 'ki', corroborated: false });
      }
    }
  }

  return {
    edges: [...edges.values()],
    services: [...new Set(nameByNodeId.values())],
    truncated: topology.truncated,
    skippedDependencies,
    noServiceNodes: nameByNodeId.size === 0 && namedNodes > 0 && dependencies > 0,
    emptyTopology: topology.nodes.length === 0,
  };
};
