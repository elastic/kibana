/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiPanel, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../ki/shared/ki_type_display';
import { LegendShape } from '../graph/canvas/shapes/legend_shape';
import type { NodeShape } from '../graph/levels';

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

  const interactiveHoverCss =
    onClick === undefined
      ? undefined
      : css`
          &:hover {
            background-color: ${euiTheme.colors.backgroundBaseInteractiveHover};
          }
        `;

  return (
    <EuiPanel
      hasShadow={false}
      hasBorder={false}
      color="transparent"
      paddingSize="s"
      onClick={onClick}
      css={interactiveHoverCss}
      data-test-subj={dataTestSubj}
    >
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        <EuiFlexItem grow={false}>
          <LegendShape shape={shape} color={color} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText
            size="s"
            color={euiTheme.colors.textHeading}
            css={isTitleCapitalized ? kiLabelCapitalizeCss : undefined}
          >
            {title}
          </EuiText>
          <EuiText size="xs" color="subdued">
            {meta}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
