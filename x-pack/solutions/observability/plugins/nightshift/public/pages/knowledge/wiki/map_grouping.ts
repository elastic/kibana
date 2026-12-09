/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_VALUE, type Dimension, type FacetIndex } from './facets';
import { groupNodes } from './grouping';
import { serviceNodeId, teamNodeId, type KnowledgeNode } from './knowledge_graph';

/** How the groups are made: the group of each node, and the node at the centre of a group. */
export interface ClusterGrouping {
  /** Node id to the value of its group; a node with none sits in `fallback`. */
  assign: Map<string, string>;
  /** Group value to the node that sits at its centre (a team's own node, for example). */
  hubs?: Map<string, string>;
  /** The group for entries with no value. */
  fallback: string;
}

export interface MapClusters {
  grouping: ClusterGrouping;
  /** The clusters in order, each with its value and the entry count the list shows for it. */
  clusters: Array<{ value: string; count: number }>;
  /** Other groups a node also belongs to: it sits in the first, with faint links to these. */
  alsoIn: Map<string, string[]>;
}

/**
 * The map's clusters are the list's groups. A node can sit in one cluster only, so one with several
 * values goes in the first (the largest) group and is linked faintly to the others; when a filter is
 * set on the grouped field only the selected values make clusters.
 */
export const buildMapClusters = (
  nodes: KnowledgeNode[],
  dimension: Dimension,
  index: FacetIndex,
  selected: readonly string[] = []
): MapClusters => {
  const groups = groupNodes(nodes, dimension, index, selected);
  const assign = new Map<string, string>();
  const hubs = new Map<string, string>();
  for (const group of groups) {
    const hub =
      dimension === 'team'
        ? teamNodeId(group.value)
        : dimension === 'service'
          ? serviceNodeId(group.value)
          : undefined;
    if (hub && group.nodes.some((node) => node.id === hub)) {
      hubs.set(group.value, hub);
    }
    for (const node of group.nodes) {
      if (!assign.has(node.id)) {
        assign.set(node.id, group.value);
      }
    }
  }
  const alsoIn = new Map<string, string[]>();
  for (const group of groups) {
    for (const node of group.nodes) {
      if (assign.get(node.id) !== group.value) {
        alsoIn.set(node.id, [...(alsoIn.get(node.id) ?? []), group.value]);
      }
    }
  }
  return {
    grouping: { assign, hubs, fallback: NO_VALUE },
    clusters: groups.map((group) => ({ value: group.value, count: group.nodes.length })),
    alsoIn,
  };
};
