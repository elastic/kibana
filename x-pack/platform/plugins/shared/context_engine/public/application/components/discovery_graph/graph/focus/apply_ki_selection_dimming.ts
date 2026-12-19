/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiscoveryEdge, RenderedNode } from '../../types';

export const applyKiSelectionDimming = ({
  renderedNodes,
  edges,
  selectedKiId,
}: {
  renderedNodes: readonly RenderedNode[];
  edges: readonly DiscoveryEdge[];
  selectedKiId: string | undefined;
}): readonly RenderedNode[] => {
  if (selectedKiId === undefined) {
    return renderedNodes;
  }

  const connectedKiIds = new Set(edges.map(({ destination }) => destination.kiNodeId));

  return renderedNodes.map((entry) => {
    if (
      entry.node.level === 'ki' &&
      entry.node.id !== selectedKiId &&
      !connectedKiIds.has(entry.node.id)
    ) {
      return { ...entry, isDimmed: true };
    }
    return entry;
  });
};
