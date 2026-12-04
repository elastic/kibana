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

export type KiTopology = Pick<TopologySnapshotProperties, 'nodes' | 'edges' | 'truncated'>;

export interface KiEdgesResult {
  edges: DependencyEdgeDraft[];
  /** Names of the service nodes, with or without an edge. */
  services: string[];
  truncated: boolean;
  /** Dependencies dropped because an end is unmatched or not a service. */
  skippedDependencies: number;
  /** Named nodes and dependencies exist but no node has the subtype `service`; likelier an unknown subtype than no services. */
  noServiceNodes: boolean;
  /** The topology has no node at all, as before the source's knowledge indicators exist. */
  emptyTopology: boolean;
}

/** Builds `ki` edges (never corroborated) between the topology's named `service` nodes. */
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
