/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euiCanAnimate, EuiFlexGroup, transparentize, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { toLabelLength, toScreenLength } from '../../../helpers';
import { GROUP_COLORS, LEVELS } from '../../levels';
import { useHoverCardHandlers } from '../hover_card/hover_card_context';
import type { DiscoveryFlowNode } from '../to_flow_node';
import { useCanvasColors } from '../use_canvas_colors';
import { useIsLargeOnScreen } from '../use_is_large_on_screen';
import { ShapeLabel } from './shape_label';

const KI_HOVER_FILL_ALPHA = 0.6;

const DotNodeComponent = ({ id, data }: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { background: canvasBackgroundColor } = useCanvasColors();
  const { level, groupId, label, r, dotR = 0, isLabelVisible } = data;
  const color = GROUP_COLORS[groupId](euiTheme);
  const isLargeEnough = useIsLargeOnScreen(r, LEVELS[level].labelMinRadiusPx);
  const showLabel = isLabelVisible && isLargeEnough;
  // The dot is not focusable, so only the pointer handlers apply.
  const { onMouseEnter, onMouseLeave } = useHoverCardHandlers(id, data);
  const pointerHandlers = { onMouseEnter, onMouseLeave };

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
        {...pointerHandlers}
        css={css({
          width: `${2 * dotR}px`,
          aspectRatio: '1',
          flexShrink: 0,
          borderRadius: '50%',
          backgroundColor: color,
          boxShadow: `0 0 0 ${toScreenLength(euiTheme.border.width.thin)} ${canvasBackgroundColor}`,
          pointerEvents: 'auto',
          [euiCanAnimate]: { transition: `background-color ${euiTheme.animation.fast} ease` },
          '&:hover': {
            backgroundColor: transparentize(color, KI_HOVER_FILL_ALPHA),
            boxShadow: `0 0 0 ${toScreenLength(euiTheme.border.width.thin)} ${color}`,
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
