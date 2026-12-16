/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  euiCanAnimate,
  EuiFlexGroup,
  mathWithUnits,
  transparentize,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { toLabelLength, toScreenLength } from '../../../helpers';
import { GROUP_COLORS, LEVELS } from '../../levels';
import type { DiscoveryFlowNode } from '../to_flow_node';
import { useCanvasColors } from '../use_canvas_colors';
import { useIsLargeOnScreen } from '../use_is_large_on_screen';
import { ShapeLabel } from './shape_label';

const KI_HOVER_FILL_ALPHA = 0.6;

const DotNodeComponent = ({
  data,
  selected = false,
}: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { background: canvasBackgroundColor } = useCanvasColors();
  const { level, groupId, label, r, dotR = 0, isLabelVisible } = data;
  const color = GROUP_COLORS[groupId](euiTheme);
  const isLargeEnough = useIsLargeOnScreen(r, LEVELS[level].labelMinRadiusPx);
  // The selected dot is the one the user came for, so its label shows at any zoom.
  const showLabel = isLabelVisible && (isLargeEnough || selected);

  const outline = `0 0 0 ${toScreenLength(euiTheme.border.width.thin)} ${canvasBackgroundColor}`;
  const hoverOutline = `0 0 0 ${toScreenLength(euiTheme.border.width.thin)} ${color}`;
  const selectionRing = `0 0 0 ${toScreenLength(
    mathWithUnits(
      [euiTheme.border.width.thin, euiTheme.border.width.thick],
      (thin, thick) => thin + thick
    )
  )} ${euiTheme.colors.primary}`;

  return (
    <EuiFlexGroup
      alignItems="center"
      justifyContent="center"
      gutterSize="none"
      responsive={false}
      // The box is the label room and overlaps its neighbours; only the dot catches the pointer.
      css={css({ width: '100%', height: '100%', pointerEvents: 'none' })}
    >
      <div
        role="img"
        aria-label={label}
        css={css({
          width: `${2 * dotR}px`,
          aspectRatio: '1',
          flexShrink: 0,
          borderRadius: '50%',
          backgroundColor: color,
          boxShadow: selected ? `${outline}, ${selectionRing}` : outline,
          pointerEvents: 'auto',
          [euiCanAnimate]: { transition: `background-color ${euiTheme.animation.fast} ease` },
          '&:hover': {
            backgroundColor: transparentize(color, KI_HOVER_FILL_ALPHA),
            boxShadow: selected ? `${hoverOutline}, ${selectionRing}` : hoverOutline,
          },
        })}
      />
      {showLabel ? (
        <ShapeLabel
          label={label}
          count={undefined}
          fontScale="xs"
          maxWidth={toLabelLength(2 * r)}
          top={`calc(50% + ${dotR}px)`}
          isAriaHidden
        />
      ) : null}
    </EuiFlexGroup>
  );
};

export const DotNode = memo(DotNodeComponent);

DotNode.displayName = 'DotNode';
