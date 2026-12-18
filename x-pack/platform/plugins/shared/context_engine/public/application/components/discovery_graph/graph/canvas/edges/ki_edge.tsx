/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transparentize, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import { getStraightPath, type EdgeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { toScreenLength } from '../../../helpers';
import { GROUP_COLORS } from '../../levels';
import type { DiscoveryFlowEdge } from './to_flow_edge';

const VISIBLE_PATH_CLASS = 'contextDiscoveryGraphKiEdgeVisible';
const HIT_PATH_CLASS = 'contextDiscoveryGraphKiEdgeHit';

const EDGE_STROKE_ALPHA = 0.85;
const HIT_HOVER_STROKE_ALPHA = 0.18;

const KiEdgeComponent = ({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps<DiscoveryFlowEdge>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const {
    edge: { label, targetGroupId },
  } = data;
  const [path] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  const groupColor = GROUP_COLORS[targetGroupId](euiTheme);
  const visibleStroke = transparentize(groupColor, EDGE_STROKE_ALPHA);
  const hitHoverStroke = transparentize(euiTheme.colors.primary, HIT_HOVER_STROKE_ALPHA);
  const visibleStrokeWidth = toScreenLength('1.5px');
  const hitStrokeWidth = toScreenLength('14px');
  const tooltip = i18n.translate('xpack.contextEngine.discoveryGraph.edgeGoToKiTitle', {
    defaultMessage: 'Go to {label}',
    values: { label },
  });

  const groupCss = css({
    [`& .${VISIBLE_PATH_CLASS}`]: {
      stroke: visibleStroke,
      strokeWidth: visibleStrokeWidth,
      strokeLinecap: 'round',
    },
    [`& .${HIT_PATH_CLASS}`]: {
      cursor: 'pointer',
      stroke: 'transparent',
      strokeWidth: hitStrokeWidth,
    },
    [`&:hover .${HIT_PATH_CLASS}`]: {
      stroke: hitHoverStroke,
    },
  });

  return (
    <g css={groupCss}>
      <title>{tooltip}</title>
      <path className={VISIBLE_PATH_CLASS} d={path} fill="none" />
      <path className={HIT_PATH_CLASS} d={path} fill="none" />
    </g>
  );
};

export const KiEdge = memo(KiEdgeComponent);

KiEdge.displayName = 'KiEdge';

export const EDGE_TYPES = { ki: KiEdge } as const;
