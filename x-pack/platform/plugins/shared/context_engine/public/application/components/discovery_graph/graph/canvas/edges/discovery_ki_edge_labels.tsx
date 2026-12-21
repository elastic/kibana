/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transparentize, useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EdgeLabelRenderer } from '@xyflow/react';
import { css } from '@emotion/react';
import { capitalize } from 'lodash';
import React, { useMemo } from 'react';
import { formatKiTypeLabel } from '../../../../../utils/ki_display';
import { ZOOM_CSS_VARIABLE } from '../../../constants';
import type { DiscoveryEdge, RenderedNode } from '../../../types';
import { GROUP_COLORS } from '../../levels';
import { useCanvasColors } from '../use_canvas_colors';
import {
  EDGE_LABEL_BACKGROUND_ALPHA,
  EDGE_LABEL_BACKGROUND_ALPHA_HOVER,
  LABEL_DISTANCE_IN_SOURCE_RADII,
} from './edge_constants';
import { getEdgeLabelFlowPosition } from './get_edge_label_position';

const getMergedEdgeLabel = (count: number): string =>
  i18n.translate('xpack.contextEngine.discoveryGraph.mergedEdgeLabel', {
    defaultMessage: '{count, plural, one {# connection} other {# connections}}',
    values: { count },
  });

export interface DiscoveryKiEdgeLabelsProps {
  edges: readonly DiscoveryEdge[];
  renderedNodes: readonly RenderedNode[];
  hoveredEdgeId?: string;
}

export const DiscoveryKiEdgeLabels = ({
  edges,
  renderedNodes,
  hoveredEdgeId,
}: DiscoveryKiEdgeLabelsProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { background: canvasBackground } = useCanvasColors();
  const { fontSize, lineHeight } = useEuiFontSize('xs');

  const nodesById = useMemo(
    () => new Map(renderedNodes.map(({ node }) => [node.id, node])),
    [renderedNodes]
  );

  return (
    <EdgeLabelRenderer>
      {edges.map((edge) => {
        const source = nodesById.get(edge.sourceId);
        const target = nodesById.get(edge.targetId);
        if (source === undefined || target === undefined) {
          return null;
        }

        const groupColor = GROUP_COLORS[edge.targetGroupId](euiTheme);
        const tint = transparentize(
          groupColor,
          edge.id === hoveredEdgeId
            ? EDGE_LABEL_BACKGROUND_ALPHA_HOVER
            : EDGE_LABEL_BACKGROUND_ALPHA
        );
        const sourceRadius = source.level === 'ki' ? (source.dotR ?? source.r) : source.r;
        const { x, y } = getEdgeLabelFlowPosition(
          source,
          target,
          sourceRadius * LABEL_DISTANCE_IN_SOURCE_RADII
        );

        return (
          <span
            key={edge.id}
            className="nodrag nopan"
            data-test-subj={`contextDiscoveryGraphEdgeLabel-${edge.id}`}
            css={css({
              position: 'absolute',
              // Brings the hovered label above overlapping ones.
              zIndex: edge.id === hoveredEdgeId ? euiTheme.levels.menu : undefined,
              pointerEvents: 'none',
              fontSize,
              fontWeight: euiTheme.font.weight.semiBold,
              lineHeight,
              padding: `${euiTheme.size.xxs} ${euiTheme.size.xs}`,
              borderRadius: euiTheme.border.radius.small,
              color: euiTheme.colors.textHeading,
              // Opaque base hides the edge stroke; the tint on top is the visible fill.
              backgroundColor: canvasBackground,
              backgroundImage: `linear-gradient(${tint}, ${tint})`,
              transform: `translate(${x}px, ${y}px) scale(calc(1 / var(${ZOOM_CSS_VARIABLE}))) translate(-50%, -50%)`,
              transformOrigin: '0 0',
            })}
          >
            {edge.count > 1
              ? getMergedEdgeLabel(edge.count)
              : capitalize(formatKiTypeLabel(edge.relation))}
          </span>
        );
      })}
    </EdgeLabelRenderer>
  );
};
