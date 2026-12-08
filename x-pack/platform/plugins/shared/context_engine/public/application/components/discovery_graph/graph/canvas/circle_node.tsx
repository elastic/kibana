/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiTextTruncate, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedNumber } from '@kbn/i18n-react';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { useDiscoveryGraphSettings } from '../../settings/settings_context';
import type { LabelPosition } from '../../settings/types';
import { useResolvedGraphColors } from '../../settings/use_resolved_graph_colors';
import { LEVELS } from '../levels';
import { NodeShape } from '../shapes/node_shape';
import type { DiscoveryFlowNode } from './to_flow_node';

interface NodeLabelProps {
  label: string;
  count: number | undefined;
  fontSize: number;
  maxWidth: number;
  showCount: boolean;
}

const nodeLabelCss = (fontSize: number) =>
  css({
    fontSize,
    textAlign: 'center',
  });

const NodeLabel = ({
  label,
  count,
  fontSize,
  maxWidth,
  showCount,
}: NodeLabelProps): React.ReactElement => (
  <EuiFlexGroup
    direction="column"
    alignItems="center"
    gutterSize="none"
    responsive={false}
    css={nodeLabelCss(fontSize)}
  >
    <EuiFlexItem grow={false}>
      <EuiTextTruncate text={label} width={maxWidth} />
    </EuiFlexItem>
    {showCount && count !== undefined ? (
      <EuiFlexItem grow={false} css={css({ fontSize: '0.75em' })}>
        <FormattedNumber value={count} />
      </EuiFlexItem>
    ) : null}
  </EuiFlexGroup>
);

const insideLabelCss = css({
  position: 'absolute',
  left: '50%',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  pointerEvents: 'none',
  width: 'max-content',
  textAlign: 'center',
});

const outsideLabelCss = (position: Exclude<LabelPosition, 'inside'>) =>
  css({
    position: 'absolute',
    left: '50%',
    ...(position === 'above' ? { top: 0, transform: 'translate(-50%, -100%)' } : {}),
    ...(position === 'below' ? { bottom: 0, transform: 'translate(-50%, 100%)' } : {}),
    pointerEvents: 'none',
    width: 'max-content',
    textAlign: 'center',
  });

const CircleNodeComponent = ({
  data,
  selected,
}: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const {
    settings: {
      geometry: {
        shapes,
        borderWidths,
        blobLobes,
        blobIrregularity,
        blobAngleJitter,
        blobRipples,
        blobSmoothness,
        blobSeed,
      },
      labels: { fontSizeRatios, widthRatio, fontWeight, showCount, positions },
    },
  } = useDiscoveryGraphSettings();
  const {
    label: labelColor,
    fillOpacity,
    hoverFillOpacity,
    getNodeColor,
    getBorderColor,
  } = useResolvedGraphColors();

  const { level, key, label, count, r, isContainer } = data;
  const levelConfig = LEVELS[level];
  const nodeColor = getNodeColor(level, key);
  const borderColor = getBorderColor(level, key);
  const shape = shapes[level];
  const labelPosition = positions[level];
  const labelFontSize = r * fontSizeRatios[level];
  const labelMaxWidth = r * widthRatio;
  const interactive = levelConfig.isFocusable && !isContainer;
  const accessibleName =
    count !== undefined
      ? i18n.translate('xpack.contextEngine.discoveryGraph.circleNodeAriaLabel', {
          defaultMessage: '{label}, {count, number}',
          values: { label, count },
        })
      : label;

  const shellCss = css({
    width: '100%',
    height: '100%',
    position: 'relative',
    fontWeight: euiTheme.font.weight[fontWeight],
    color: labelColor,
    // Clicks on the focused circle and on KIs must not reach the pane (it zooms out); outer
    // containers stay click-through.
    pointerEvents: isContainer && !selected ? 'none' : 'auto',
  });

  const shapeCss = css({
    position: 'absolute',
    inset: 0,
  });

  const labelContent = isContainer ? null : (
    <NodeLabel
      label={label}
      count={count}
      fontSize={labelFontSize}
      maxWidth={labelMaxWidth}
      showCount={showCount}
    />
  );

  const renderLabel = (): React.ReactNode => {
    if (labelContent === null) {
      return null;
    }
    if (labelPosition === 'inside') {
      return (
        <div className="discovery-graph-inside-circle-label" css={insideLabelCss}>
          {labelContent}
        </div>
      );
    }
    return (
      <div className="discovery-graph-outside-circle-label" css={outsideLabelCss(labelPosition)}>
        {labelContent}
      </div>
    );
  };

  const shellProps = {
    direction: 'column' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gutterSize: 'none' as const,
    responsive: false,
    css: shellCss,
  };

  const nodeShape = (
    <NodeShape
      css={shapeCss}
      shape={shape}
      fill={nodeColor}
      fillOpacity={fillOpacity}
      hoverFillOpacity={interactive ? hoverFillOpacity : undefined}
      stroke={borderColor}
      strokeWidth={borderWidths[level]}
      interactive={interactive}
      seed={key}
      blobLobes={blobLobes}
      blobIrregularity={blobIrregularity}
      blobAngleJitter={blobAngleJitter}
      blobRipples={blobRipples}
      blobSmoothness={blobSmoothness}
      blobSeed={blobSeed}
    />
  );

  if (interactive) {
    return (
      <EuiFlexGroup {...shellProps} component="button" type="button" aria-label={accessibleName}>
        {nodeShape}
        {renderLabel()}
      </EuiFlexGroup>
    );
  }

  return (
    <EuiFlexGroup {...shellProps} aria-hidden={isContainer ? true : undefined}>
      {nodeShape}
      {renderLabel()}
    </EuiFlexGroup>
  );
};

export const CircleNode = memo(CircleNodeComponent);

CircleNode.displayName = 'CircleNode';
