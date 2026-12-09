/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { KI_LABEL_MIN_RADIUS_PX } from '../../../constants';
import { toScreenLength } from '../../../helpers';
import { GROUP_COLORS } from '../../levels';
import type { DiscoveryFlowNode } from '../to_flow_node';
import { useCanvasColors } from '../use_canvas_colors';
import { useIsLargeOnScreen } from '../use_is_large_on_screen';
import { ShapeLabel } from './shape_label';

const DotNodeComponent = ({ data }: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { background: canvasBackgroundColor } = useCanvasColors();
  const { groupId, label, r, dotR = 0, isLabelVisible } = data;
  const isLargeEnough = useIsLargeOnScreen(r, KI_LABEL_MIN_RADIUS_PX);
  const showLabel = isLabelVisible && isLargeEnough;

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
        // Without a visible label, hovering the dot still tells what it is.
        title={showLabel ? undefined : label}
        css={css({
          width: `${2 * dotR}px`,
          aspectRatio: '1',
          flexShrink: 0,
          borderRadius: '50%',
          backgroundColor: GROUP_COLORS[groupId](euiTheme),
          border: `${toScreenLength(euiTheme.border.width.thin)} solid ${canvasBackgroundColor}`,
          pointerEvents: 'auto',
        })}
      />
      {showLabel ? (
        <ShapeLabel
          label={label}
          count={undefined}
          fontScale="xs"
          maxWidth={`${2 * r}px`}
          top={`calc(50% + ${dotR}px)`}
          isAriaHidden
        />
      ) : null}
    </EuiFlexGroup>
  );
};

export const DotNode = memo(DotNodeComponent);

DotNode.displayName = 'DotNode';
