/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

// EuiPanel is a block, so it stretches to the parent. fit-content hugs the rows inside it.
export const connectionDetailsPanel = css`
  width: fit-content;
  max-width: 100%;
`;

// Without this the url panel's intrinsic minimum width acts as a floor, so narrow viewports push the
// API key controls outside the page instead of truncating the url.
export const endpointUrlItem = css`
  min-width: 0;
`;

// EUI's form max width is the standard control size. Width on the flex item holds the field there;
// min-width 0 lets it shrink when the row is narrower.
export const endpointUrlFieldItem = ({ euiTheme }: UseEuiTheme) => css`
  min-width: 0;
  width: ${euiTheme.components.forms.maxWidth};
`;
