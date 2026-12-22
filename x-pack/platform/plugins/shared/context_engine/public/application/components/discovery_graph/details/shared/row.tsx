/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiText,
  EuiTextBlockTruncate,
  useEuiTheme,
} from '@elastic/eui';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../ki/shared/ki_type_display';
import { LegendShape } from '../../graph/canvas/shapes/legend_shape';
import type { NodeShape } from '../../graph/levels';

const DETAILS_ROW_TITLE_MAX_LINES = 2;

export interface DetailsRowProps {
  shape: NodeShape;
  color: string;
  title: string;
  isTitleCapitalized?: boolean;
  /** Second line under the title. */
  meta: React.ReactNode;
  onClick?: () => void;
  'data-test-subj'?: string;
}

export const DetailsRow = ({
  shape,
  color,
  title,
  isTitleCapitalized = false,
  meta,
  onClick,
  'data-test-subj': dataTestSubj,
}: DetailsRowProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiPanel
      hasShadow={false}
      hasBorder={false}
      color="transparent"
      paddingSize="s"
      onClick={onClick}
      data-test-subj={dataTestSubj}
    >
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        <EuiFlexItem grow={false}>
          <LegendShape shape={shape} color={color} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiTextBlockTruncate lines={DETAILS_ROW_TITLE_MAX_LINES} cloneElement title={title}>
            <EuiText
              size="s"
              color={euiTheme.colors.textHeading}
              css={isTitleCapitalized ? kiLabelCapitalizeCss : undefined}
            >
              {title}
            </EuiText>
          </EuiTextBlockTruncate>
          <EuiText size="xs" color="subdued">
            {meta}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
