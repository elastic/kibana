/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiTextColor, EuiToolTip } from '@elastic/eui';
import { ANR_RATE_THRESHOLD } from '../../../../../common/mobile/freezes';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { KpiPanel } from '../../../../components/kpi_panel';
import { useFormatters } from '../../../../hooks/use_formatters';
import { NOT_ENOUGH_DATA_LABEL } from '../../../../labels';
import {
  ANR_RATE_DESCRIPTION,
  ANR_RATE_NOT_ENOUGH_DATA_TOOLTIP,
  ANR_RATE_TITLE,
  HANG_SESSIONS_DESCRIPTION,
  HANG_SESSIONS_NOT_ENOUGH_DATA_TOOLTIP,
  HANG_SESSIONS_TITLE,
  HANG_USERS_DESCRIPTION,
  HANG_USERS_NOT_ENOUGH_DATA_TOOLTIP,
  HANG_USERS_TITLE,
} from './freeze_rate_labels';

const NotEnoughData = ({ tooltip }: { tooltip: string }) => (
  <EuiToolTip content={tooltip}>
    <span tabIndex={0}>{NOT_ENOUGH_DATA_LABEL}</span>
  </EuiToolTip>
);

/**
 * The freeze rates of the platforms shown: Android's ANR rate, iOS's shares with a hang. A
 * platform is shown when it has users and reports its freezes.
 */
export function FreezeRates({
  anr,
  hang,
  showsAndroid,
  showsIos,
}: Pick<MobileFreezeRatesResponse, 'anr' | 'hang'> & { showsAndroid: boolean; showsIos: boolean }) {
  const { formatPrecisePercent } = useFormatters();

  return (
    <EuiFlexGroup gutterSize="m" wrap data-test-subj="digitalExperienceMobileFreezeRates">
      {showsAndroid && (
        <KpiPanel
          label={ANR_RATE_TITLE}
          hint={ANR_RATE_DESCRIPTION}
          value={
            anr.rate === null ? (
              <NotEnoughData tooltip={ANR_RATE_NOT_ENOUGH_DATA_TOOLTIP} />
            ) : (
              <EuiTextColor color={anr.rate > ANR_RATE_THRESHOLD ? 'danger' : 'default'}>
                {formatPrecisePercent(anr.rate)}
              </EuiTextColor>
            )
          }
          isLoading={false}
          data-test-subj="digitalExperienceMobileAnrRate"
        />
      )}
      {showsIos && (
        <KpiPanel
          label={HANG_USERS_TITLE}
          hint={HANG_USERS_DESCRIPTION}
          value={
            hang.userRate === null ? (
              <NotEnoughData tooltip={HANG_USERS_NOT_ENOUGH_DATA_TOOLTIP} />
            ) : (
              formatPrecisePercent(hang.userRate)
            )
          }
          isLoading={false}
          data-test-subj="digitalExperienceMobileHangUserRate"
        />
      )}
      {showsIos && (
        <KpiPanel
          label={HANG_SESSIONS_TITLE}
          hint={HANG_SESSIONS_DESCRIPTION}
          value={
            hang.sessionRate === null ? (
              <NotEnoughData tooltip={HANG_SESSIONS_NOT_ENOUGH_DATA_TOOLTIP} />
            ) : (
              formatPrecisePercent(hang.sessionRate)
            )
          }
          isLoading={false}
          data-test-subj="digitalExperienceMobileHangSessionRate"
        />
      )}
    </EuiFlexGroup>
  );
}
