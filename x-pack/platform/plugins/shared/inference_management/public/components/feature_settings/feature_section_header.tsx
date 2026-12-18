/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiBadgeGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

interface FeatureSectionHeaderProps {
  parentName: string;
  parentDescription: string;
  isTechPreview: boolean;
  isBeta: boolean;
}

export const FeatureSectionHeader: React.FC<FeatureSectionHeaderProps> = ({
  parentName,
  parentDescription,
  isTechPreview,
  isBeta,
}) => (
  <EuiFlexGroup direction="column" gutterSize="xs">
    <EuiFlexItem>
      <EuiFlexGroup alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="s">
            <h3>{parentName}</h3>
          </EuiTitle>
        </EuiFlexItem>
        {(isTechPreview || isBeta) && (
          <EuiFlexItem grow={false}>
            <EuiBadgeGroup>
              {isTechPreview && (
                <EuiBadge>
                  {i18n.translate('xpack.searchInferenceEndpoints.settings.techPreview', {
                    defaultMessage: 'Technical Preview',
                  })}
                </EuiBadge>
              )}
              {isBeta && (
                <EuiBadge>
                  {i18n.translate('xpack.searchInferenceEndpoints.settings.betaBadge', {
                    defaultMessage: 'Beta',
                  })}
                </EuiBadge>
              )}
            </EuiBadgeGroup>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="s" color="subdued" data-test-subj={`featureSectionDescription-${parentName}`}>
        <p>{parentDescription}</p>
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);
