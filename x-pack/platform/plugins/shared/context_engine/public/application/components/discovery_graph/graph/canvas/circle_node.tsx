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
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedNumber } from '@kbn/i18n-react';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { LABEL_FONT_RATIO, LABEL_WIDTH_RATIO } from '../../constants';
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
        <FormattedNumber value={count} />
      </EuiFlexItem>
    ) : null}
  </EuiFlexGroup>
);

const CircleNodeComponent = ({
  data,
  selected,
}: NodeProps<DiscoveryFlowNode>): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { level, label, count, r, isContainer } = data;
  const levelConfig = LEVELS[level];
  const color = levelConfig.getColor(euiTheme);
  const labelFontSize = r * LABEL_FONT_RATIO;
  const labelMaxWidth = r * LABEL_WIDTH_RATIO;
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
    borderRadius: '50%',
    border: `${euiTheme.border.width.thin} solid ${color}`,
    backgroundColor: transparentize(color, 0.1),
    fontWeight: euiTheme.font.weight.medium,
    // Clicks on the focused circle and on KIs must not reach the pane (it zooms out); outer
    // containers stay click-through.
    pointerEvents: isContainer && !selected ? 'none' : 'auto',
    ...(interactive && { '&:hover': { backgroundColor: transparentize(color, 0.05) } }),
  });

  const shellProps = {
    alignItems: 'center',
    justifyContent: 'center',
    gutterSize: 'none',
    responsive: false,
    css: shellCss,
  } as const;

  if (interactive) {
    return (
      <EuiFlexGroup {...shellProps} component="button" type="button" aria-label={accessibleName}>
        <NodeLabel label={label} count={count} fontSize={labelFontSize} maxWidth={labelMaxWidth} />
      </EuiFlexGroup>
    );
  }

  return (
    <EuiFlexGroup {...shellProps} aria-hidden={isContainer ? true : undefined}>
      {isContainer ? null : (
        <NodeLabel label={label} count={count} fontSize={labelFontSize} maxWidth={labelMaxWidth} />
      )}
    </EuiFlexGroup>
  );
};

export const CircleNode = memo(CircleNodeComponent);

CircleNode.displayName = 'CircleNode';
