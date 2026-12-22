/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../ki/shared/ki_type_display';
import { LegendShape } from '../../graph/canvas/shapes/legend_shape';
import type { NodeShape } from '../../graph/levels';

interface DetailsHeaderProps {
  title: React.ReactNode;
  isTitleCapitalized?: boolean;
  /** Left of the title. Omitted at the top level, which has no shape. */
  shape?: { shape: NodeShape; color: string };
  summary: React.ReactNode;
  'data-test-subj'?: string;
}

export const DetailsHeader = ({
  title,
  isTitleCapitalized = false,
  shape,
  summary,
  'data-test-subj': dataTestSubj,
}: DetailsHeaderProps): React.ReactElement => (
  <div data-test-subj={dataTestSubj}>
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      {shape !== undefined ? (
        <EuiFlexItem grow={false}>
          <LegendShape shape={shape.shape} color={shape.color} />
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem>
        <EuiTitle size="s" css={isTitleCapitalized ? kiLabelCapitalizeCss : undefined}>
          <h2>{title}</h2>
        </EuiTitle>
      </EuiFlexItem>
    </EuiFlexGroup>
    <EuiSpacer size="s" />
    <EuiText size="s" color="subdued">
      <p>{summary}</p>
    </EuiText>
  </div>
);
