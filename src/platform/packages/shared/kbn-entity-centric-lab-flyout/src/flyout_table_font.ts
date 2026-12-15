/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css } from '@emotion/react';
import { euiFontSize, useEuiTheme } from '@elastic/eui';
import { useEntityFlyoutServices } from './services_context';

/**
 * Inventory font-size variant applied to flyout tables.
 * Data-grid `s` is 12px, which is EuiText `xs`. Data-grid `m` is 14px, which is EuiText `s`.
 */
export const useFlyoutTableFont = () => {
  const { tabSize = 's' } = useEntityFlyoutServices();
  const euiThemeContext = useEuiTheme();
  const scale = tabSize === 'm' ? 's' : 'xs';
  const { fontSize, lineHeight } = euiFontSize(euiThemeContext, scale);
  const textSize = tabSize === 'm' ? ('s' as const) : ('xs' as const);
  // Beats the table's own compressed/uncompressed type so density keeps padding only.
  const tableCss = css`
    table {
      font-size: ${fontSize};
      line-height: ${lineHeight};
    }
  `;
  return { textSize, tableCss };
};
