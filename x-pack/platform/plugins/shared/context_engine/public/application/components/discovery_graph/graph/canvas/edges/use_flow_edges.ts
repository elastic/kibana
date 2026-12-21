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
import type { DiscoveryEdge, DiscoveryEdgeDestination } from '../../../types';
import { GROUP_COLORS } from '../../levels';
import { getEdgeStroke } from './get_edge_stroke';
import { toFlowEdge, type DiscoveryFlowEdge } from './to_flow_edge';

const getEdgeAriaLabel = ({ links }: DiscoveryEdge): string =>
  links.length > 1
    ? i18n.translate('xpack.contextEngine.discoveryGraph.edgeShowKisAriaLabel', {
        defaultMessage: 'Show {count, number} connected Knowledge documents',
        values: { count: links.length },
      })
    : i18n.translate('xpack.contextEngine.discoveryGraph.edgeGoToKiAriaLabel', {
        defaultMessage: 'Go to {label}',
        values: { label: links[0].label },
      });

/** The edge whose connections list is open, and the viewport point it was opened at. */
export interface EdgeMenuState {
  edgeId: string;
  x: number;
  y: number;
}

export interface UseFlowEdgesResult {
  flowEdges: DiscoveryFlowEdge[];
  hoveredEdgeId: string | undefined;
  onEdgeClick: EdgeMouseHandler<DiscoveryFlowEdge>;
  onEdgeMouseEnter: EdgeMouseHandler<DiscoveryFlowEdge>;
  onEdgeMouseLeave: () => void;
}

interface UseFlowEdgesOptions {
  edges: readonly DiscoveryEdge[];
  onEdgeNavigate: (destination: DiscoveryEdgeDestination) => void;
  /** Called instead of navigating when the clicked edge stands for several KIs. */
  onEdgeMenuOpen: (menu: EdgeMenuState) => void;
}

/** Edges for `ReactFlow`, styled by hover, with the edge mouse handlers. */
export const useFlowEdges = ({
  edges,
  onEdgeNavigate,
  onEdgeMenuOpen,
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
    ({ clientX, clientY }, { data: { edge } }) => {
      const [first, ...rest] = edge.links;
      if (rest.length === 0) {
        onEdgeNavigate(first.destination);
        return;
      }
      onEdgeMenuOpen({ edgeId: edge.id, x: clientX, y: clientY });
    },
    [onEdgeNavigate, onEdgeMenuOpen]
  );

  return { flowEdges, hoveredEdgeId, onEdgeClick, onEdgeMouseEnter, onEdgeMouseLeave };
};
