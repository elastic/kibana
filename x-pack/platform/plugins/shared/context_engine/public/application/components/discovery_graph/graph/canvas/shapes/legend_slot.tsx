/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React from 'react';

interface LegendSlotProps {
  children: React.ReactNode;
  'data-test-subj'?: string;
}

export const LegendSlot = ({
  children,
  'data-test-subj': dataTestSubj,
}: LegendSlotProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup
      alignItems="center"
      justifyContent="center"
      gutterSize="none"
      responsive={false}
      css={css({
        width: euiTheme.size.base,
        height: euiTheme.size.base,
        flexShrink: 0,
      })}
      aria-hidden
      data-test-subj={dataTestSubj}
    >
      {children}
    </EuiFlexGroup>
  );
};
