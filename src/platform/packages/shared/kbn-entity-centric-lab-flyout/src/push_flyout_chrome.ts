/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css } from '@emotion/react';
import type { EuiThemeComputed } from '@elastic/eui';

/**
 * Lab push still uses EUI's overlay flyout so the page inset stays custom.
 * Overlay chrome includes a drop shadow; push should be a flat panel with a
 * hairline edge instead.
 */
export const pushFlyoutChromeCss = (euiTheme: EuiThemeComputed) => css`
  &&& {
    box-shadow: none;
    border-inline-start: ${euiTheme.border.thin};
  }
`;
