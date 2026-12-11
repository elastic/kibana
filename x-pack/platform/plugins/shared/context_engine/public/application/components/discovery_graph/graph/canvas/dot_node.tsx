/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiTextTruncate, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { DOT_SIZE_RATIO, LABEL_FONT_RATIO } from '../../constants';
import { LEVELS } from '../levels';
import type { DiscoveryFlowNode } from './to_flow_node';
import { useShowLabel } from './use_show_label';

const DotNodeComponent = ({ data }: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { level, label, r } = data;
  const labelFontSize = r * LABEL_FONT_RATIO;
  const showLabel = useShowLabel(labelFontSize);

  return (
    <EuiFlexGroup
      role="img"
      aria-label={label}
      // Without a visible label, hovering the dot still tells what it is.
      title={showLabel ? undefined : label}
      direction="column"
      alignItems="center"
      justifyContent="center"
      gutterSize="none"
      responsive={false}
      // Catching the click here keeps it from reaching the pane, which zooms out.
      css={css({ width: '100%', height: '100%', pointerEvents: 'auto' })}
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
      {showLabel ? (
        <div aria-hidden="true" style={{ fontSize: labelFontSize }}>
          <EuiTextTruncate text={label} width={2 * r} />
        </div>
      ) : null}
    </EuiFlexGroup>
  );
};

export const DotNode = memo(DotNodeComponent);

DotNode.displayName = 'DotNode';
