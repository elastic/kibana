/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiTextColor } from '@elastic/eui';
import { ANR_RATE_THRESHOLD } from '../../../../../common/mobile/freezes';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { KpiPanel } from '../../../../components/kpi_panel';
import { useFormatters } from '../../../../hooks/use_formatters';
import {
  ANR_RATE_DESCRIPTION,
  ANR_RATE_TITLE,
  HANG_SESSIONS_DESCRIPTION,
  HANG_SESSIONS_TITLE,
  HANG_USERS_DESCRIPTION,
  HANG_USERS_TITLE,
} from './freeze_rate_labels';

/** The freeze rates of the platforms with users: Android's ANR rate, iOS's shares with a hang. */
export function FreezeRates({ anr, hang }: Pick<MobileFreezeRatesResponse, 'anr' | 'hang'>) {
  const { formatPrecisePercent } = useFormatters();

  return (
    <EuiFlexGroup gutterSize="m" wrap data-test-subj="digitalExperienceMobileFreezeRates">
      {anr.rate !== null && (
        <KpiPanel
          label={ANR_RATE_TITLE}
          hint={ANR_RATE_DESCRIPTION}
          value={
            <EuiTextColor color={anr.rate > ANR_RATE_THRESHOLD ? 'danger' : 'default'}>
              {formatPrecisePercent(anr.rate)}
            </EuiTextColor>
          }
          isLoading={false}
          data-test-subj="digitalExperienceMobileAnrRate"
        />
      )}
      {hang.userRate !== null && (
        <KpiPanel
          label={HANG_USERS_TITLE}
          hint={HANG_USERS_DESCRIPTION}
          value={formatPrecisePercent(hang.userRate)}
          isLoading={false}
          data-test-subj="digitalExperienceMobileHangUserRate"
        />
      )}
      {hang.sessionRate !== null && (
        <KpiPanel
          label={HANG_SESSIONS_TITLE}
          hint={HANG_SESSIONS_DESCRIPTION}
          value={formatPrecisePercent(hang.sessionRate)}
          isLoading={false}
          data-test-subj="digitalExperienceMobileHangSessionRate"
        />
      )}
    </EuiFlexGroup>
  );
}
