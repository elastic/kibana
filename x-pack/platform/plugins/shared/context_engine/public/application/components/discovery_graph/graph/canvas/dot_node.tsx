/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiTextTruncate, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { DOT_SIZE_RATIO, LABEL_FONT_RATIO } from '../../constants';
import { LEVELS } from '../levels';
import type { DiscoveryFlowNode } from './to_flow_node';

const DotNodeComponent = ({ data }: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { level, label, r } = data;

  return (
    <div
      role="img"
      aria-label={label}
      // The native tooltip shows the full title.
      title={label}
      css={css({
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        color: euiTheme.colors.text,
        // React Flow sets `pointer-events: none` on nodes that are not selectable or draggable.
        // Catching the click here keeps it from reaching the pane, which zooms out.
        pointerEvents: 'auto',
      })}
    >
      <div
        css={css({
          width: `${DOT_SIZE_RATIO * 100}%`,
          flexShrink: 0,
          aspectRatio: '1',
          borderRadius: '50%',
          backgroundColor: LEVELS[level].getColor(euiTheme),
        })}
      />
      <div aria-hidden="true" style={{ fontSize: r * LABEL_FONT_RATIO }}>
        <EuiTextTruncate text={label} width={2 * r} />
      </div>
    </div>
  );
};

export const DotNode = memo(DotNodeComponent);

DotNode.displayName = 'DotNode';
