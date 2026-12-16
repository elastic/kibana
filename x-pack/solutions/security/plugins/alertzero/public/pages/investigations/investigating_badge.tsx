/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, euiCanAnimate, useEuiTheme } from '@elastic/eui';
import { css, keyframes } from '@emotion/react';
import { TABLE } from './translations';

const pulse = keyframes`
  0%, 100% { opacity: 1; }
  50% { opacity: 0.25; }
`;

/** Marks a row a worker is still running for, with a dot that pulses while it does. */
export const InvestigatingBadge: React.FC<{ 'data-test-subj'?: string }> = ({
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiBadge color="hollow" data-test-subj={dataTestSubj}>
      <span
        aria-hidden="true"
        css={css`
          display: inline-block;
          width: ${euiTheme.size.s};
          height: ${euiTheme.size.s};
          margin-right: ${euiTheme.size.xs};
          border-radius: 50%;
          background-color: ${euiTheme.colors.primary};
          ${euiCanAnimate} {
            animation: ${pulse} 1.4s ease-in-out infinite;
          }
        `}
      />
      {TABLE.investigating}
    </EuiBadge>
  );
};
