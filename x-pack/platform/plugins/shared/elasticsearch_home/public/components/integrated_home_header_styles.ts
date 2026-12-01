/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

export const projectBadge = ({ euiTheme }: UseEuiTheme) => css`
  width: fit-content;
  padding: ${euiTheme.size.xs} ${euiTheme.size.s};
  border: ${euiTheme.border.thin};
  border-radius: ${euiTheme.border.radius.medium};

  p {
    margin-block: 0;
  }
`;

// Right side of the header panel. Hidden once the card is too narrow to keep the copy readable.
export const headerIllustration = ({ euiTheme }: UseEuiTheme) => css`
  display: none;

  @media (min-width: ${euiTheme.breakpoint.l}px) {
    display: block;
    width: 340px;
    flex-shrink: 0;
  }
`;

// Sits on the project-name row, pushed to the right of the badge.
export const headerBackground = css`
  display: block;
  height: 120px;
  width: auto;
  max-width: min(520px, 52vw);
  pointer-events: none;
  user-select: none;
`;
