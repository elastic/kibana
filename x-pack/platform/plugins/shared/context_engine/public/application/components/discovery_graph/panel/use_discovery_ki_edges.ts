/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useKiConnections } from '../../../hooks/use_ki_connections';
import { getKiEdges } from '../graph/edges/get_ki_edges';
import type { DiscoveryEdge, DiscoveryLayout, KiNode, RenderedNode } from '../types';

const EMPTY_EDGES: DiscoveryEdge[] = [];

export const useDiscoveryKiEdges = ({
  aiIndexId,
  layout,
  renderedNodes,
  selectedKi,
}: {
  aiIndexId: string;
  layout: DiscoveryLayout;
  renderedNodes: readonly RenderedNode[];
  selectedKi: KiNode | undefined;
}): DiscoveryEdge[] => {
  const { connections } = useKiConnections({
    aiIndexId,
    kiId: selectedKi?.ki.id ?? '',
    index: selectedKi?.ki.index ?? '',
    enabled: selectedKi !== undefined,
  });

  return useMemo(() => {
    if (selectedKi === undefined || connections === undefined) {
      return EMPTY_EDGES;
    }
    return getKiEdges({
      source: selectedKi,
      connections,
      renderedNodes,
      layout,
    });
  }, [selectedKi, connections, renderedNodes, layout]);
};
