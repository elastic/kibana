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
import { useDiscoveryGraphSettings } from '../../settings/settings_context';
import { useResolvedGraphColors } from '../../settings/use_resolved_graph_colors';
import { NodeShape } from '../shapes/node_shape';
import type { DiscoveryFlowNode } from './to_flow_node';
import { useShowLabel } from './use_show_label';

const DotNodeComponent = ({ data }: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const {
    settings: {
      geometry: {
        shapes,
        kiDotSizeRatio,
        borderWidths,
        blobLobes,
        blobIrregularity,
        blobAngleJitter,
        blobRipples,
        blobSmoothness,
        blobSeed,
      },
      labels: { fontSizeRatio, widthRatio, fontWeight, showKiLabels },
    },
  } = useDiscoveryGraphSettings();
  const { label: labelColor, getNodeColor, getBorderColor } = useResolvedGraphColors();

  const { level, key, label, r } = data;
  const labelFontSize = r * fontSizeRatio;
  const showLabelAtZoom = useShowLabel(labelFontSize);
  const showLabel = showKiLabels && showLabelAtZoom;
  const nodeColor = getNodeColor(level, key);
  const borderColor = getBorderColor(level, key);
  const shape = shapes[level];
  const kiBorderWidth = borderWidths.ki;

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
      css={css({
        width: '100%',
        height: '100%',
        pointerEvents: 'auto',
        fontWeight: euiTheme.font.weight[fontWeight],
        color: labelColor,
      })}
    >
      <div
        css={css({
          width: `${kiDotSizeRatio * 100}%`,
          flexShrink: 0,
          aspectRatio: '1',
        })}
      >
        <NodeShape
          shape={shape}
          fill={nodeColor}
          fillOpacity={1}
          stroke={borderColor}
          strokeWidth={kiBorderWidth}
          interactive={false}
          seed={key}
          blobLobes={blobLobes}
          blobIrregularity={blobIrregularity}
          blobAngleJitter={blobAngleJitter}
          blobRipples={blobRipples}
          blobSmoothness={blobSmoothness}
          blobSeed={blobSeed}
        />
      </div>
      {showLabel ? (
        <div aria-hidden="true" style={{ fontSize: labelFontSize }}>
          <EuiTextTruncate text={label} width={r * widthRatio} />
        </div>
      ) : null}
    </EuiFlexGroup>
  );
};

export const DotNode = memo(DotNodeComponent);

DotNode.displayName = 'DotNode';
