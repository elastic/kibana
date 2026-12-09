/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiToolTip } from '@elastic/eui';
import type { SignificantEventsWorkflowCancellation } from '@kbn/significant-events-schema';
import React from 'react';
import { ONBOARDING_CANCELLATION_LABELS } from './translations';

interface OnboardingCancellationBadgeProps {
  cancellation: SignificantEventsWorkflowCancellation;
}

export const OnboardingCancellationBadge = ({
  cancellation: { code, reason },
}: OnboardingCancellationBadgeProps) => {
  const label = ONBOARDING_CANCELLATION_LABELS[code] ?? code;
  if (!reason) {
    return <EuiBadge color="warning">{label}</EuiBadge>;
  }
  return (
    <EuiToolTip content={reason}>
      <EuiBadge color="warning" tabIndex={0}>
        {label}
      </EuiBadge>
    </EuiToolTip>
  );
};
