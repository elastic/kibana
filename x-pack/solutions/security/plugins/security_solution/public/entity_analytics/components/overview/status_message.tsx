/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiText, type EuiTextProps } from '@elastic/eui';

export const StatusMessage: React.FC<{
  children: React.ReactNode;
  color?: EuiTextProps['color'];
}> = ({ children, color = 'subdued' }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon type="warning" color="warning" size="s" aria-hidden="true" />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="s" color={color}>
        {children}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);
