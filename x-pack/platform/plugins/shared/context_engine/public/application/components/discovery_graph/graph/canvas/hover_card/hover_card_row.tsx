/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import { FormattedNumber } from '@kbn/i18n-react';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';
import type { NodeShape } from '../../levels';
import { LegendShape } from '../shapes/legend_shape';

export interface HoverCardRowProps {
  shape: NodeShape;
  color: string;
  label: string;
  value?: number;
  isLabelCapitalized?: boolean;
}

export const HoverCardRow = ({
  shape,
  color,
  label,
  value,
  isLabelCapitalized = false,
}: HoverCardRowProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="flexStart" responsive={false}>
      <EuiFlexItem grow={false}>
        <LegendShape shape={shape} color={color} />
      </EuiFlexItem>
      <EuiFlexItem grow>
        <EuiText
          size="xs"
          color={euiTheme.colors.textHeading}
          css={isLabelCapitalized ? kiLabelCapitalizeCss : undefined}
        >
          {label}
        </EuiText>
      </EuiFlexItem>
      {value !== undefined ? (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" textAlign="right">
            <FormattedNumber value={value} />
          </EuiText>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
