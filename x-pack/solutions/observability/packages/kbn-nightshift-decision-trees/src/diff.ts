/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decisionEdgeKey } from './edge_key';
import type { DecisionEdgeView, DecisionNodeView, DecisionTreeView } from './types';

/** Fields of a node that can change between versions, used to label a modification. */
export type DecisionNodeField = 'node_type' | 'label' | 'node_metadata';

export interface DecisionNodeChange {
  node_id: string;
  before: DecisionNodeView;
  after: DecisionNodeView;
  changed_fields: DecisionNodeField[];
}

export interface DecisionTreeDiff {
  nodes_added: DecisionNodeView[];
  nodes_removed: DecisionNodeView[];
  nodes_modified: DecisionNodeChange[];
  edges_added: DecisionEdgeView[];
  edges_removed: DecisionEdgeView[];
}

const nodeMetadataEqual = (
  before: DecisionNodeView['node_metadata'],
  after: DecisionNodeView['node_metadata']
): boolean => (before?.description ?? '') === (after?.description ?? '');

const nodeChangedFields = (
  before: DecisionNodeView,
  after: DecisionNodeView
): DecisionNodeField[] => {
  const changed: DecisionNodeField[] = [];
  if (before.node_type !== after.node_type) {
    changed.push('node_type');
  }
  if (before.label !== after.label) {
    changed.push('label');
  }
  if (!nodeMetadataEqual(before.node_metadata, after.node_metadata)) {
    changed.push('node_metadata');
  }
  return changed;
};

/**
 * Compares two parsed decision trees and returns the nodes that were added, removed or modified
 * and the edges that were added or removed. Nodes are matched by `node_id`, edges by
 * source/target/condition, so an edge has nothing left to modify.
 */
export const diffDecisionTrees = (
  before: DecisionTreeView,
  after: DecisionTreeView
): DecisionTreeDiff => {
  const beforeNodes = new Map(before.nodes.map((node) => [node.node_id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.node_id, node]));

  const nodesAdded: DecisionNodeView[] = [];
  const nodesRemoved: DecisionNodeView[] = [];
  const nodesModified: DecisionNodeChange[] = [];

  for (const [nodeId, afterNode] of afterNodes) {
    const beforeNode = beforeNodes.get(nodeId);
    if (!beforeNode) {
      nodesAdded.push(afterNode);
      continue;
    }
    const changedFields = nodeChangedFields(beforeNode, afterNode);
    if (changedFields.length > 0) {
      nodesModified.push({
        node_id: nodeId,
        before: beforeNode,
        after: afterNode,
        changed_fields: changedFields,
      });
    }
  }

  for (const [nodeId, beforeNode] of beforeNodes) {
    if (!afterNodes.has(nodeId)) {
      nodesRemoved.push(beforeNode);
    }
  }

  const beforeEdges = new Map(before.edges.map((edge) => [decisionEdgeKey(edge), edge]));
  const afterEdges = new Map(after.edges.map((edge) => [decisionEdgeKey(edge), edge]));

  const edgesAdded: DecisionEdgeView[] = [];
  const edgesRemoved: DecisionEdgeView[] = [];

  for (const [key, afterEdge] of afterEdges) {
    if (!beforeEdges.has(key)) {
      edgesAdded.push(afterEdge);
    }
  }

  for (const [key, beforeEdge] of beforeEdges) {
    if (!afterEdges.has(key)) {
      edgesRemoved.push(beforeEdge);
    }
  }

  return {
    nodes_added: nodesAdded,
    nodes_removed: nodesRemoved,
    nodes_modified: nodesModified,
    edges_added: edgesAdded,
    edges_removed: edgesRemoved,
  };
};
