/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, useEuiTheme, useIsWithinMaxBreakpoint } from '@elastic/eui';
import React from 'react';
import { CANVAS_HEIGHT } from './constants';

interface SidePanelLayoutProps {
  main: React.ReactNode;
  side: React.ReactNode;
  sideLabel: string;
}

/** The side panel sits right of the main content and drops below it on narrow screens. */
export const SidePanelLayout = ({
  main,
  side,
  sideLabel,
}: SidePanelLayoutProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const isStacked = useIsWithinMaxBreakpoint('l');

  return (
    <EuiFlexGroup direction={isStacked ? 'column' : 'row'} gutterSize="m" responsive={false}>
      <EuiFlexItem>{main}</EuiFlexItem>
      <EuiFlexItem
        grow={false}
        component="aside"
        aria-label={sideLabel}
        css={isStacked ? undefined : { width: euiTheme.base * 22.5, height: CANVAS_HEIGHT }}
      >
        {side}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
