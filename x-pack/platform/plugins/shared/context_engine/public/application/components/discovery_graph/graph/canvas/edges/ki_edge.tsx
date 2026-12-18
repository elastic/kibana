/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euiCanAnimate, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import { getStraightPath, type EdgeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { toScreenLength } from '../../../helpers';
import { useCanvasColors } from '../use_canvas_colors';
import type { DiscoveryFlowEdge } from './to_flow_edge';

const VISIBLE_PATH_CLASS = 'contextDiscoveryGraphKiEdgeVisible';
const HIT_PATH_CLASS = 'contextDiscoveryGraphKiEdgeHit';

const KiEdgeComponent = ({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps<DiscoveryFlowEdge>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { edge: edgeColor } = useCanvasColors();
  const {
    edge: { label },
  } = data;
  const [path] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  const normalStrokeWidth = toScreenLength('2px');
  const hoverStrokeWidth = toScreenLength('3px');
  const hitStrokeWidth = toScreenLength('12px');
  const tooltip = i18n.translate('xpack.contextEngine.discoveryGraph.edgeGoToKiTitle', {
    defaultMessage: 'Go to {label}',
    values: { label },
  });

  const groupCss = css({
    [`& .${VISIBLE_PATH_CLASS}`]: {
      stroke: edgeColor,
      strokeWidth: normalStrokeWidth,
      [euiCanAnimate]: { transition: `stroke-width ${euiTheme.animation.fast} ease` },
    },
    [`&:hover .${VISIBLE_PATH_CLASS}`]: {
      strokeWidth: hoverStrokeWidth,
    },
    [`& .${HIT_PATH_CLASS}`]: {
      cursor: 'pointer',
      strokeWidth: hitStrokeWidth,
    },
  });

  return (
    <g css={groupCss}>
      <title>{tooltip}</title>
      <path className={VISIBLE_PATH_CLASS} d={path} fill="none" />
      <path className={HIT_PATH_CLASS} d={path} fill="none" stroke="transparent" />
    </g>
  );
};

export const KiEdge = memo(KiEdgeComponent);

KiEdge.displayName = 'KiEdge';

export const EDGE_TYPES = { ki: KiEdge } as const;
