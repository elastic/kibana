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

type CancellationBadgeColor = 'warning' | 'hollow';

const BADGE_COLOR_BY_CODE: Readonly<Record<OnboardingBlockerCode, CancellationBadgeColor>> = {
  invalid_query: 'warning',
  invalid_timestamp: 'warning',
  index_not_found: 'warning',
  no_documents: 'hollow',
  no_recent_documents: 'hollow',
};

export const getCancellationBadgeColor = (code?: string): CancellationBadgeColor =>
  code && Object.hasOwn(BADGE_COLOR_BY_CODE, code)
    ? BADGE_COLOR_BY_CODE[code as OnboardingBlockerCode]
    : 'hollow';

export const OnboardingCancellationBadge = ({
  cancellation,
  finishedAt,
}: OnboardingCancellationBadgeProps) => {
  const dateFormat = useKibana().services.uiSettings.get<string>('dateFormat');
  const reason = cancellation?.reason;
  const label = getOnboardingCancellationLabel(cancellation?.code);
  const color = getCancellationBadgeColor(cancellation?.code);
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
