/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel } from '@elastic/eui';
import React from 'react';
import { CANVAS_HEIGHT } from '../../constants';

export interface DiscoveryGraphFrameProps {
  children: React.ReactNode;
  'data-test-subj'?: string;
}

/** Bordered, viewport-sized box shared by the canvas, its loading skeleton and the empty state. */
export const DiscoveryGraphFrame = ({
  children,
  'data-test-subj': dataTestSubj,
}: DiscoveryGraphFrameProps): React.ReactElement => (
  <EuiPanel
    hasBorder
    hasShadow={false}
    paddingSize="none"
    borderRadius="m"
    css={{ height: CANVAS_HEIGHT, overflow: 'hidden' }}
    data-test-subj={dataTestSubj}
  >
    {children}
  </EuiPanel>
);
