/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiTextTruncate,
  transparentize,
  useEuiFocusRing,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { LABEL_FONT_RATIO, LABEL_WIDTH_RATIO, STROKE_WORLD_RATIO } from '../../constants';
import { LEVELS } from '../levels';
import type { DiscoveryFlowNode } from './to_flow_node';

interface NodeLabelProps {
  label: string;
  count: number | undefined;
  fontSize: number;
  maxWidth: number;
}

const NodeLabel = ({ label, count, fontSize, maxWidth }: NodeLabelProps): React.ReactElement => (
  <EuiFlexGroup
    direction="column"
    alignItems="center"
    gutterSize="none"
    responsive={false}
    style={{ fontSize }}
  >
    <EuiFlexItem grow={false}>
      <EuiTextTruncate text={label} width={maxWidth} />
    </EuiFlexItem>
    {count !== undefined ? (
      <EuiFlexItem grow={false} style={{ fontSize: '0.75em' }}>
        {count}
      </EuiFlexItem>
    ) : null}
  </EuiFlexGroup>
);

const CircleNodeComponent = ({ id, data }: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const focusRingCss = useEuiFocusRing('outset');
  const { level, label, count, r, isContainer, isSelected, onActivate } = data;
  const levelConfig = LEVELS[level];
  const color = levelConfig.getColor(euiTheme);
  const fill = transparentize(color, 0.1);
  const hoverFill = transparentize(color, 0.05);
  const borderWidth = r * STROKE_WORLD_RATIO;
  const labelFontSize = r * LABEL_FONT_RATIO;
  const labelMaxWidth = r * LABEL_WIDTH_RATIO;
  const interactive = levelConfig.isFocusable && !isContainer;

  const shellCss = css({
    width: '100%',
    height: '100%',
    borderRadius: '50%',
    boxSizing: 'border-box',
    backgroundColor: fill,
    borderStyle: 'solid',
    borderColor: color,
    color: euiTheme.colors.text,
    fontWeight: euiTheme.font.weight.medium,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  });

  const interactiveShellCss = css([
    shellCss,
    {
      appearance: 'none',
      padding: 0,
      margin: 0,
      // React Flow sets `pointer-events: none` on nodes that are not selectable or draggable.
      pointerEvents: 'auto',
      cursor: 'pointer',
      '&:hover': {
        backgroundColor: hoverFill,
      },
    },
    css(focusRingCss),
  ]);

  // Clicks on the focused circle and on KIs must not reach the pane, which zooms out. Outer
  // containers stay transparent, so a click outside the focused circle still does.
  const inertShellCss = css([
    shellCss,
    {
      pointerEvents: isContainer && !isSelected ? 'none' : 'auto',
    },
  ]);

  if (interactive) {
    return (
      <button
        type="button"
        aria-label={label}
        css={interactiveShellCss}
        style={{ borderWidth }}
        onClick={() => {
          onActivate(id);
        }}
      >
        <NodeLabel label={label} count={count} fontSize={labelFontSize} maxWidth={labelMaxWidth} />
      </button>
    );
  }

  return (
    <div css={inertShellCss} style={{ borderWidth }} aria-hidden={isContainer ? true : undefined}>
      {isContainer ? null : (
        <NodeLabel label={label} count={count} fontSize={labelFontSize} maxWidth={labelMaxWidth} />
      )}
    </div>
  );
};

export const CircleNode = memo(CircleNodeComponent);

CircleNode.displayName = 'CircleNode';
