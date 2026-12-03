/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

// Right side of the header panel. Hidden once the card is too narrow to keep the copy readable.
export const headerIllustration = ({ euiTheme }: UseEuiTheme) => css`
  display: none;

  @media (min-width: ${euiTheme.breakpoint.l}px) {
    display: block;
    width: 340px;
    flex-shrink: 0;
    padding-block: ${euiTheme.size.l};
    padding-inline-end: ${euiTheme.size.l};
  }
`;
