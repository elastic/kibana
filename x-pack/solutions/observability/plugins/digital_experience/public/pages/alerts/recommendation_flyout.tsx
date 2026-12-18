/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext, useState } from 'react';
import {
  EuiBadge,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEnvironmentLabel } from '@kbn/apm-types';
import { i18n } from '@kbn/i18n';

type SavingState = [boolean, (saving: boolean) => void];
const FlyoutSavingContext = createContext<SavingState | null>(null);

export const useRecommendationSaving = (): SavingState => {
  const inline = useState(false);
  return useContext(FlyoutSavingContext) ?? inline;
};

export function RecommendationFlyout({
  serviceName,
  environment,
  onClose,
  children,
}: {
  serviceName: string;
  environment?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const titleId = useGeneratedHtmlId({ prefix: 'digitalExperienceRecommendedAlertsTitle' });
  const savingState = useState(false);
  const [saving] = savingState;
  return (
    <EuiFlyout
      ownFocus
      size="l"
      aria-labelledby={titleId}
      hideCloseButton={saving}
      onClose={() => {
        if (!saving) onClose();
      }}
      data-test-subj="digitalExperienceRecommendedAlertsFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>
            {i18n.translate('xpack.digitalExperience.recommendations.flyoutTitle', {
              defaultMessage: 'Alert recommendations',
            })}
          </h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiBadge color="primary">{serviceName}</EuiBadge>{' '}
        <EuiBadge color="hollow">
          {environment
            ? getEnvironmentLabel(environment)
            : i18n.translate('xpack.digitalExperience.applications.allEnvironmentsLabel', {
                defaultMessage: 'All environments',
              })}
        </EuiBadge>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <FlyoutSavingContext.Provider value={savingState}>{children}</FlyoutSavingContext.Provider>
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}
