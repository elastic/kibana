/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { euiCanAnimate, useEuiTheme } from '@elastic/eui';
import { css, keyframes } from '@emotion/react';
import { TABLE } from './translations';

const DOT_SIZE_PX = 3;
const DOT_DELAYS_MS = [0, 150, 300] as const;

const typing = keyframes`
  0%, 80%, 100% { opacity: 0.25; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-1px); }
`;

/** The AI Agent button's text gradient, from primary to assistance. */
const useAiGradient = (): string => {
  const { euiTheme } = useEuiTheme();
  return `linear-gradient(135deg, ${euiTheme.colors.textPrimary} 2.98%, ${euiTheme.colors.textAssistance} 66.24%)`;
};

/** "Investigating" in the AI text gradient, followed by typing dots while a worker runs. */
export const InvestigatingBadge: React.FC<{ 'data-test-subj'?: string }> = ({
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();
  const gradient = useAiGradient();

  return (
    <span
      css={css`
        display: inline-flex;
        align-items: center;
        gap: ${euiTheme.size.xs};
      `}
      data-test-subj={dataTestSubj}
    >
      <span
        css={css`
          background: ${gradient};
          background-clip: text;
          -webkit-background-clip: text;
          color: transparent;
          -webkit-text-fill-color: transparent;
        `}
      >
        {TABLE.investigating}
      </span>
      <span
        aria-hidden="true"
        css={css`
          display: inline-flex;
          align-items: center;
          gap: 2px;
        `}
      >
        {DOT_DELAYS_MS.map((delay) => (
          <span
            key={delay}
            css={css`
              width: ${DOT_SIZE_PX}px;
              height: ${DOT_SIZE_PX}px;
              border-radius: 50%;
              background: ${gradient};
              ${euiCanAnimate} {
                animation: ${typing} 1.2s ease-in-out infinite;
                animation-delay: ${delay}ms;
              }
            `}
          />
        ))}
      </span>
    </span>
  );
};
