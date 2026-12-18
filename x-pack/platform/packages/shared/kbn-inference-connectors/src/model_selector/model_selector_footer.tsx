/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiPopoverFooter, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export const ModelSelectorFooter = () => (
  <EuiPopoverFooter paddingSize="s">
    <EuiFlexGroup justifyContent="center" alignItems="center" gutterSize="xs" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type="info" size="s" color="subdued" aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          {i18n.translate('inferenceConnectors.modelSelector.costFooter', {
            defaultMessage: 'Model usage incurs costs.',
          })}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  </EuiPopoverFooter>
);
