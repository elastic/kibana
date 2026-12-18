/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiTitle, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

/** Overview section heading: the design uses a semi-bold 24px title rather than EuiTitle's bold. */
export const SectionTitle: React.FC<{ children: string }> = ({ children }) => {
  const { euiTheme } = useEuiTheme();
  const styles = css({
    fontWeight: euiTheme.font.weight.semiBold,
    lineHeight: euiTheme.size.xl,
  });

  return (
    <EuiTitle size="m" css={styles}>
      <h2>{children}</h2>
    </EuiTitle>
  );
};
