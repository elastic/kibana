/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiLoadingSpinner, useEuiTheme } from '@elastic/eui';

/** A small spinner for the end of a badge, where the chevron of an interactive badge sits. */
export const BadgeLoadingSpinner: React.FC<{ 'data-test-subj': string }> = ({
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiLoadingSpinner
      size="s"
      css={css`
        margin-inline-start: ${euiTheme.size.xs};
      `}
      data-test-subj={dataTestSubj}
    />
  );
};
