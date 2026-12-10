/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiSpacer, EuiToolTip } from '@elastic/eui';
import { FormattedRelative } from '@kbn/i18n-react';
import type {
  OnboardingBlockerCode,
  SignificantEventsWorkflowCancellation,
} from '@kbn/significant-events-schema';
import React from 'react';
import { formatTimestamp } from '../../common/format_timestamp';
import { useKibana } from '../../hooks/use_kibana';
import { getOnboardingCancellationLabel } from './translations';

interface OnboardingCancellationBadgeProps {
  cancellation?: SignificantEventsWorkflowCancellation;
  finishedAt?: string;
}

const NOTHING_TO_FIX_CODES: ReadonlySet<string> = new Set<OnboardingBlockerCode>([
  'no_documents',
  'no_recent_documents',
]);

export const OnboardingCancellationBadge = ({
  cancellation,
  finishedAt,
}: OnboardingCancellationBadgeProps) => {
  const dateFormat = useKibana().services.uiSettings.get<string>('dateFormat');
  const reason = cancellation?.reason;
  const label = getOnboardingCancellationLabel(cancellation?.code);
  const color = cancellation && !NOTHING_TO_FIX_CODES.has(cancellation.code) ? 'warning' : 'hollow';
  if (!reason && !finishedAt) {
    return <EuiBadge color={color}>{label}</EuiBadge>;
  }
  return (
    <EuiToolTip
      content={
        <>
          {reason}
          {reason && finishedAt && <EuiSpacer size="s" />}
          {finishedAt && (
            <time dateTime={finishedAt}>
              <FormattedRelative value={finishedAt} /> ({formatTimestamp(finishedAt, dateFormat)})
            </time>
          )}
        </>
      }
    >
      <EuiBadge color={color} tabIndex={0}>
        {label}
      </EuiBadge>
    </EuiToolTip>
  );
};
