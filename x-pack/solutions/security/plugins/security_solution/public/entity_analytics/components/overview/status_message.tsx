/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiText, type EuiTextProps } from '@elastic/eui';

type StatusMessageSize = 's' | 'xs';

// EuiIcon has no 'xs' size, so the 'xs' text size is paired with a custom icon pixel size.
const ICON_STYLE_BY_SIZE: Record<StatusMessageSize, React.CSSProperties | undefined> = {
  s: undefined,
  xs: { width: 10, height: 10 },
};

export const StatusMessage: React.FC<{
  children: React.ReactNode;
  size?: StatusMessageSize;
  color?: EuiTextProps['color'];
}> = ({ children, size = 's', color = 'subdued' }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon
        type="warning"
        color="warning"
        size="s"
        style={ICON_STYLE_BY_SIZE[size]}
        aria-hidden="true"
      />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size={size} color={color}>
        {children}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);
