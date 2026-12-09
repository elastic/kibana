/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel } from '@elastic/eui';
import React from 'react';
import { CANVAS_HEIGHT } from '../../constants';

interface DiscoveryGraphFrameProps {
  children: React.ReactNode;
  'data-test-subj'?: string;
  role?: React.AriaRole;
  'aria-label'?: string;
}

/** Bordered, viewport-sized box shared by the canvas, its loading skeleton and the empty state. */
export const DiscoveryGraphFrame = ({
  children,
  'data-test-subj': dataTestSubj,
  role,
  'aria-label': ariaLabel,
}: DiscoveryGraphFrameProps): React.ReactElement => (
  <EuiPanel
    hasBorder
    hasShadow={false}
    paddingSize="none"
    borderRadius="m"
    css={{ height: CANVAS_HEIGHT, overflow: 'hidden' }}
    data-test-subj={dataTestSubj}
    role={role}
    aria-label={ariaLabel}
  >
    {children}
  </EuiPanel>
);
