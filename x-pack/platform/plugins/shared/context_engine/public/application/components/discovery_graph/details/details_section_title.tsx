/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiNotificationBadge, EuiText } from '@elastic/eui';
import { FormattedNumber } from '@kbn/i18n-react';
import React from 'react';

interface DetailsSectionTitleProps {
  title: React.ReactNode;
  count?: number;
  'data-test-subj'?: string;
}

export const DetailsSectionTitle = ({
  title,
  count,
  'data-test-subj': dataTestSubj,
}: DetailsSectionTitleProps): React.ReactElement => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} data-test-subj={dataTestSubj}>
    <EuiFlexItem grow={false}>
      <EuiText size="xs" color="subdued">
        <strong>{title}</strong>
      </EuiText>
    </EuiFlexItem>
    {count !== undefined ? (
      <EuiFlexItem grow={false}>
        <EuiNotificationBadge color="subdued">
          <FormattedNumber value={count} />
        </EuiNotificationBadge>
      </EuiFlexItem>
    ) : null}
  </EuiFlexGroup>
);
