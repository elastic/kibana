/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EdgeMouseHandler } from '@xyflow/react';
import { useCallback, useMemo, useState } from 'react';
import type { DiscoveryEdge } from '../../../types';
import { GROUP_COLORS } from '../../levels';
import { getEdgeStroke } from './get_edge_stroke';
import { toFlowEdge, type DiscoveryFlowEdge } from './to_flow_edge';

const getEdgeAriaLabel = ({ count, label }: DiscoveryEdge): string =>
  count > 1
    ? i18n.translate('xpack.contextEngine.discoveryGraph.edgeGoToKisAriaLabel', {
        defaultMessage: 'Go to {count, number} connected Knowledge documents',
        values: { count },
      })
    : i18n.translate('xpack.contextEngine.discoveryGraph.edgeGoToKiAriaLabel', {
        defaultMessage: 'Go to {label}',
        values: { label },
      });

export interface UseFlowEdgesResult {
  flowEdges: DiscoveryFlowEdge[];
  hoveredEdgeId: string | undefined;
  onEdgeClick: EdgeMouseHandler<DiscoveryFlowEdge>;
  onEdgeMouseEnter: EdgeMouseHandler<DiscoveryFlowEdge>;
  onEdgeMouseLeave: () => void;
}

interface UseFlowEdgesOptions {
  edges: readonly DiscoveryEdge[];
  onEdgeNavigate: (edge: DiscoveryEdge) => void;
}

/** Edges for `ReactFlow`, styled by hover, with the edge mouse handlers. */
export const useFlowEdges = ({
  edges,
  onEdgeNavigate,
}: UseFlowEdgesOptions): UseFlowEdgesResult => {
  const { euiTheme } = useEuiTheme();
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | undefined>();

  const flowEdges = useMemo(
    () =>
      edges.map((discoveryEdge) => {
        const groupColor = GROUP_COLORS[discoveryEdge.targetGroupId](euiTheme);
        const isHovered = discoveryEdge.id === hoveredEdgeId;
        const stroke = getEdgeStroke(groupColor, isHovered);
        return toFlowEdge(discoveryEdge, {
          stroke,
          isHovered,
          ariaLabel: getEdgeAriaLabel(discoveryEdge),
        });
      }),
    [edges, euiTheme, hoveredEdgeId]
  );

  const onEdgeMouseEnter = useCallback<EdgeMouseHandler<DiscoveryFlowEdge>>(
    (_event, { id }) => setHoveredEdgeId(id),
    []
  );

  const onEdgeMouseLeave = useCallback(() => setHoveredEdgeId(undefined), []);

  const onEdgeClick = useCallback<EdgeMouseHandler<DiscoveryFlowEdge>>(
    (_event, { data }) => onEdgeNavigate(data.edge),
    [onEdgeNavigate]
  );

  return { flowEdges, hoveredEdgeId, onEdgeClick, onEdgeMouseEnter, onEdgeMouseLeave };
};
