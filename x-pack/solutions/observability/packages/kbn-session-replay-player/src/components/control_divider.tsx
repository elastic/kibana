/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiFlexItem } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';

const styles = {
  rule: ({ euiTheme }: UseEuiTheme) =>
    css`
      display: block;
      block-size: ${euiTheme.size.base};
      border-inline-start: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
    `,
};

/** A thin rule between groups of controls. */
export const ControlDivider = () => {
  const { rule } = useMemoCss(styles);
  return (
    <EuiFlexItem grow={false} aria-hidden="true">
      <span css={rule} />
    </EuiFlexItem>
  );
};
