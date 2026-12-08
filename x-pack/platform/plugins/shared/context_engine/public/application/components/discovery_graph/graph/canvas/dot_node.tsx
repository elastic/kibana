/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiTextTruncate, useEuiTheme } from '@elastic/eui';
import { css, type SerializedStyles } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { useDiscoveryGraphSettings } from '../../settings/settings_context';
import type { LabelPosition } from '../../settings/types';
import { useResolvedGraphColors } from '../../settings/use_resolved_graph_colors';
import { NodeShape } from '../shapes/node_shape';
import type { DiscoveryFlowNode } from './to_flow_node';
import { useShowLabel } from './use_show_label';

const dotWrapperCss = (kiDotSizeRatio: number) =>
  css({
    position: 'relative',
    width: `${kiDotSizeRatio * 100}%`,
    flexShrink: 0,
    aspectRatio: '1',
  });

const kiLabelBaseCss = css({
  position: 'absolute',
  left: '50%',
  pointerEvents: 'none',
  textAlign: 'center',
  width: 'max-content',
});

const KI_LABEL_POSITION_CSS: Record<LabelPosition, SerializedStyles> = {
  inside: css({ top: '50%', transform: 'translate(-50%, -50%)' }),
  above: css({ top: 0, transform: 'translate(-50%, -100%)' }),
  below: css({ bottom: 0, transform: 'translate(-50%, 100%)' }),
};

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
      labels: { fontSizeRatios, widthRatio, fontWeight, showKiLabels, positions },
    },
  } = useDiscoveryGraphSettings();
  const { label: labelColor, getNodeColor, getBorderColor } = useResolvedGraphColors();

  const { level, key, label, r } = data;
  const labelFontSize = r * fontSizeRatios.ki;
  const labelMaxWidth = r * widthRatio;
  const kiLabelPosition = positions.ki;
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
      <div css={dotWrapperCss(kiDotSizeRatio)}>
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
        {showLabel ? (
          <div
            className="discovery-graph-ki-dot-label"
            aria-hidden="true"
            css={[kiLabelBaseCss, KI_LABEL_POSITION_CSS[kiLabelPosition]]}
            style={{ fontSize: labelFontSize, maxWidth: labelMaxWidth }}
          >
            <EuiTextTruncate text={label} width={labelMaxWidth} />
          </div>
        ) : null}
      </div>
    </EuiFlexGroup>
  );
};

export const DotNode = memo(DotNodeComponent);

DotNode.displayName = 'DotNode';
