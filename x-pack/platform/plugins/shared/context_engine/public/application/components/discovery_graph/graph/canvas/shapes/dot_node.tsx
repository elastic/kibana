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
import type { DiscoveryFlowNode } from '../to_flow_node';
import { useCanvasColors } from '../use_canvas_colors';
import { useIsLargeOnScreen } from '../use_is_large_on_screen';
import { EdgeAnchor } from './edge_anchor';
import { KiSelectedLabel } from './ki_selected_label';
import { ShapeLabel } from './shape_label';

const KI_HOVER_FILL_ALPHA = 0.6;
const KI_SELECTED_RING_DIAMETER_SCALE = 2.2;
const KI_SELECTED_RING_FILL_ALPHA = 0.18;

const DotNodeComponent = ({ data, selected }: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { background: canvasBackgroundColor } = useCanvasColors();
  const { level, groupId, label, r, dotR = 0, isLabelVisible, isDimmed } = data;
  const { dimmedOpacity } = LEVELS[level];
  const color = GROUP_COLORS[groupId](euiTheme);
  const isLargeEnough = useIsLargeOnScreen(r, LEVELS[level].labelMinRadiusPx);
  const showLabel = isLabelVisible && isLargeEnough;
  const selectedRingRadius = KI_SELECTED_RING_DIAMETER_SCALE * dotR;
  const selectedRingSize = `${2 * selectedRingRadius}px`;
  const selectedDotOutline = `0 0 0 ${toScreenLength(euiTheme.border.width.thick)} ${euiTheme.colors.textHeading}`;
  const defaultDotOutline = `0 0 0 ${toScreenLength(euiTheme.border.width.thin)} ${canvasBackgroundColor}`;
  const hoverDotOutline = `0 0 0 ${toScreenLength(euiTheme.border.width.thin)} ${color}`;
  const dotOutline = selected ? selectedDotOutline : defaultDotOutline;

  return (
    <EuiFlexGroup
      alignItems="center"
      justifyContent="center"
      gutterSize="none"
      responsive={false}
      // The box is the label room and overlaps its neighbours; only the dot catches the pointer.
      css={css({
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        position: 'relative',
        opacity: isDimmed ? dimmedOpacity : 1,
        [euiCanAnimate]: { transition: `opacity ${euiTheme.animation.fast} ease` },
        ...(isDimmed ? { '&:hover': { opacity: 1 } } : {}),
      })}
    >
      <div
        role="img"
        aria-label={label}
        // Without a visible label, hovering the dot still tells what it is.
        title={!selected && !showLabel ? label : undefined}
        css={css({
          width: `${2 * dotR}px`,
          aspectRatio: '1',
          flexShrink: 0,
          borderRadius: '50%',
          backgroundColor: color,
          boxShadow: dotOutline,
          cursor: selected ? 'default' : 'pointer',
          pointerEvents: 'auto',
          [euiCanAnimate]: { transition: `background-color ${euiTheme.animation.fast} ease` },
          // A translucent selected dot shows the edge ends behind it.
          '&:hover': selected
            ? undefined
            : {
                backgroundColor: transparentize(color, KI_HOVER_FILL_ALPHA),
                boxShadow: hoverDotOutline,
              },
        })}
      />
      {selected ? (
        <div
          aria-hidden
          data-test-subj="contextDiscoveryGraphKiSelectedRing"
          css={css({
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: selectedRingSize,
            height: selectedRingSize,
            transform: 'translate(-50%, -50%)',
            borderRadius: '50%',
            border: `${toScreenLength(euiTheme.border.width.thin)} solid ${color}`,
            backgroundColor: transparentize(color, KI_SELECTED_RING_FILL_ALPHA),
            pointerEvents: 'none',
            boxSizing: 'border-box',
          })}
        />
      ) : null}
      {selected ? <KiSelectedLabel label={label} ringRadius={selectedRingRadius} r={r} /> : null}
      {showLabel && !selected ? (
        <ShapeLabel
          label={label}
          count={undefined}
          fontScale="xs"
          maxWidth={toLabelLength(2 * r)}
          top={`calc(50% + ${dotR}px)`}
          isAriaHidden
        />
      ) : null}
      <EdgeAnchor />
    </EuiFlexGroup>
  );
};

export const DotNode = memo(DotNodeComponent);

DotNode.displayName = 'DotNode';
