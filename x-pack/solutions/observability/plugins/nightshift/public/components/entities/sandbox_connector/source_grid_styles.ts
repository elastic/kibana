/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css, type SerializedStyles } from '@emotion/react';
import type { EuiThemeComputed } from '@elastic/eui';

export const sourceGridStyles = (euiTheme: EuiThemeComputed): SerializedStyles => css`
  display: grid;
  /* Fit at most two cards per row, with a single column when the panel is too narrow. */
  grid-template-columns: repeat(
    auto-fill,
    minmax(min(100%, max(220px, (100% - ${euiTheme.size.base}) / 2)), 1fr)
  );
  gap: ${euiTheme.size.base};
  align-items: stretch;
`;
