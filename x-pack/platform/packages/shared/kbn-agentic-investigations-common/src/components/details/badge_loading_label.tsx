/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiLoadingSpinner, useEuiTheme } from '@elastic/eui';

interface BadgeLoadingLabelProps {
  children: React.ReactNode;
  isLoading: boolean;
  /** `data-test-subj` of the spinner. */
  'data-test-subj': string;
}

/**
 * A badge label with a small spinner at its end, where the chevron of an interactive badge sits.
 * The flex wrapper centers the spinner on the label; inline, it would sit on the text baseline.
 */
export const BadgeLoadingLabel: React.FC<BadgeLoadingLabelProps> = ({
  children,
  isLoading,
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();

  if (!isLoading) {
    return <>{children}</>;
  }

  return (
    <span
      css={css`
        display: inline-flex;
        align-items: center;
        gap: ${euiTheme.size.xs};
        vertical-align: top;
      `}
    >
      {children}
      <EuiLoadingSpinner size="s" data-test-subj={dataTestSubj} />
    </span>
  );
};
