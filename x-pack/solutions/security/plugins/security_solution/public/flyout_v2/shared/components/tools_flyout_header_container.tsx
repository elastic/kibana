/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React from 'react';
import type { EuiFlyoutHeaderProps } from '@elastic/eui';
import { EuiFlyoutHeader, useEuiTheme } from '@elastic/eui';

/**
 * `EuiFlyoutHeader` of the tools flyouts (Entities, Correlations, Analyzer, Prevalence, ...), with
 * the highlighted background that sets their title area apart from the content. Holds a
 * `ToolsFlyoutHeader`. Takes the props of `EuiFlyoutHeader`.
 */
export const ToolsFlyoutHeaderContainer: FC<EuiFlyoutHeaderProps> = (props) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlyoutHeader
      {...props}
      css={{ backgroundColor: euiTheme.colors.backgroundBaseHighlighted }}
    />
  );
};

ToolsFlyoutHeaderContainer.displayName = 'ToolsFlyoutHeaderContainer';
