/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiSwitchProps } from '@elastic/eui';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiSwitch, EuiText, EuiTitle } from '@elastic/eui';

interface SwitchRowProps extends Omit<EuiSwitchProps, 'label' | 'showLabel'> {
  title: string;
  description: string;
}

/**
 * A setting with its title and description on the left and a switch on the right.
 */
export const SwitchRow: React.FC<SwitchRowProps> = ({ title, description, ...switchProps }) => (
  <EuiFlexGroup
    alignItems="flexStart"
    justifyContent="spaceBetween"
    gutterSize="l"
    responsive={false}
  >
    <EuiFlexItem grow>
      <EuiTitle size="xxs">
        <h4>{title}</h4>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued" component="p" css={{ maxInlineSize: '60%' }}>
        {description}
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiSwitch {...switchProps} label={title} showLabel={false} />
    </EuiFlexItem>
  </EuiFlexGroup>
);
