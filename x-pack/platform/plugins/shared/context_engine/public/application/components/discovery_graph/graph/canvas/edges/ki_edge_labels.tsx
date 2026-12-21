/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EdgeLabelRenderer } from '@xyflow/react';
import { css } from '@emotion/react';
import { capitalize } from 'lodash';
import React, { useMemo } from 'react';
import { formatKiTypeLabel } from '../../../../../utils/ki_display';
import { ZOOM_COMPENSATION_SCALE } from '../../../helpers';
import type { DiscoveryEdge, RenderedNode } from '../../../types';
import { EDGE_LABEL_Z_INDEX, GROUP_COLORS } from '../../levels';
import { useCanvasColors } from '../use_canvas_colors';
import {
  EDGE_LABEL_BACKGROUND_ALPHA,
  EDGE_LABEL_BACKGROUND_ALPHA_HOVER,
  LABEL_DISTANCE_IN_SOURCE_RADII,
} from './edge_constants';
import { getEdgeLabelFlowPosition } from './get_edge_label_position';
import { getEdgeStroke } from './get_edge_stroke';

const getMergedEdgeLabel = (count: number): string =>
  i18n.translate('xpack.contextEngine.discoveryGraph.mergedEdgeLabel', {
    defaultMessage: '{count, plural, one {# connection} other {# connections}}',
    values: { count },
  });

export interface KiEdgeLabelsProps {
  edges: readonly DiscoveryEdge[];
  renderedNodes: readonly RenderedNode[];
  hoveredEdgeId?: string;
}

export const KiEdgeLabels = ({
  edges,
  renderedNodes,
  hoveredEdgeId,
}: KiEdgeLabelsProps): React.ReactElement => {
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

        const [firstLink] = edge.links;
        const edgeLabel =
          edge.links.length > 1
            ? getMergedEdgeLabel(edge.links.length)
            : capitalize(formatKiTypeLabel(firstLink.relation));

        const groupColor = GROUP_COLORS[edge.targetGroupId](euiTheme);
        const isHovered = edge.id === hoveredEdgeId;
        const tintAlpha = isHovered
          ? EDGE_LABEL_BACKGROUND_ALPHA_HOVER
          : EDGE_LABEL_BACKGROUND_ALPHA;
        const sourceRadius = source.level === 'ki' ? (source.dotR ?? source.r) : source.r;
        const { x, y } = getEdgeLabelFlowPosition(
          source,
          target,
          sourceRadius * LABEL_DISTANCE_IN_SOURCE_RADII
        );

        return (
          <span
            key={edge.id}
            data-test-subj={`contextDiscoveryGraphEdgeLabel-${edge.id}`}
            css={css({
              position: 'absolute',
              // Labels sit above edge strokes and KI dots. The hovered one also tops overlapping labels.
              zIndex: isHovered ? euiTheme.levels.menu : EDGE_LABEL_Z_INDEX,
              pointerEvents: 'none',
              fontSize,
              fontWeight: euiTheme.font.weight.semiBold,
              lineHeight,
              padding: `${euiTheme.size.xxs} ${euiTheme.size.xs}`,
              border: `${euiTheme.border.width.thin} solid ${getEdgeStroke(groupColor, isHovered)}`,
              borderRadius: euiTheme.border.radius.inline,
              color: euiTheme.colors.textHeading,
              // Group color mixed into the canvas background: opaque, so the edge stroke is hidden.
              backgroundColor: `color-mix(in srgb, ${groupColor} ${Math.round(tintAlpha * 100)}%, ${canvasBackground})`,
              transform: `translate(${x}px, ${y}px) ${ZOOM_COMPENSATION_SCALE} translate(-50%, -50%)`,
              transformOrigin: '0 0',
            })}
          >
            {edgeLabel}
          </span>
        );
      })}
    </EdgeLabelRenderer>
  );
};
