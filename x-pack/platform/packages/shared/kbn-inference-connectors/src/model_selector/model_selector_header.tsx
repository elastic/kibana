/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiPopoverTitle, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

interface ModelSelectorHeaderProps {
  manageUrl?: string;
  'data-test-subj': string;
}

export const ModelSelectorHeader = ({
  manageUrl,
  'data-test-subj': dataTestSubj,
}: ModelSelectorHeaderProps) => (
  <EuiPopoverTitle paddingSize="s">
    <EuiFlexGroup
      justifyContent="spaceBetween"
      alignItems="center"
      gutterSize="s"
      responsive={false}
    >
      <EuiFlexItem grow={false}>
        <EuiTitle size="xxs">
          <h3>
            {i18n.translate('inferenceConnectors.modelSelector.title', {
              defaultMessage: 'Models',
            })}
          </h3>
        </EuiTitle>
      </EuiFlexItem>
      {manageUrl && (
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            color="text"
            iconType="gear"
            href={manageUrl}
            data-test-subj={`${dataTestSubj}ManageButton`}
          >
            {i18n.translate('inferenceConnectors.modelSelector.manageButtonLabel', {
              defaultMessage: 'Manage',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  </EuiPopoverTitle>
);
