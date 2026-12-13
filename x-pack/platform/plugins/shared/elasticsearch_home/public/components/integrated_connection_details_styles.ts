/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

// Hug the url and copy button. min-width 0 lets the url truncate when the row is narrower.
export const endpointUrlFieldItem = css`
  min-width: 0;
  width: fit-content;
  max-width: 100%;
`;

// Replaces the panel border so the corner radius can match the split button beside it.
export const endpointUrlPanel = ({ euiTheme }: UseEuiTheme) => css`
  border: ${euiTheme.border.thin};
  border-radius: ${euiTheme.border.radius.control};
`;
