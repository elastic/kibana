/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGrid, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FREEZE_KINDS } from '../../../../../common/mobile/fields';
import type {
  MobileCrashRateResponse,
  MobileFreezesResponse,
} from '../../../../../common/types/mobile';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { MobileSection, type MobileSectionState } from '../mobile_section';
import { CrashRateChart } from './crash_rate_chart';
import { FreezesChart } from './freezes_chart';
import type { MobileCrashRateState } from './use_mobile_crash_rate';
import type { MobileFreezesState } from './use_mobile_freezes';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.stability.title', {
  defaultMessage: 'Stability',
});

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.stability.loadError', {
  defaultMessage: 'Could not load the stability metrics',
});

const LOADING_LABEL = i18n.translate('xpack.digitalExperience.mobile.stability.loading', {
  defaultMessage: 'Loading the stability metrics',
});

interface StabilityResponse {
  crashRate: MobileCrashRateResponse;
  freezes: MobileFreezesResponse;
}

/**
 * The application's stability: its crash rate over time, then its ANRs and its hangs side by side.
 * Without data, each panel says so, keeping its header and tooltip.
 */
export function Stability({
  crashRateState: { crashRate, ...crashRateStatus },
  freezesState: { freezes, ...freezesStatus },
}: {
  crashRateState: MobileCrashRateState;
  freezesState: MobileFreezesState;
}) {
  const { setTimeRange } = useTimeRange();
  const state: MobileSectionState<StabilityResponse> = {
    response: crashRate && freezes ? { crashRate, freezes } : undefined,
    isLoading: crashRateStatus.isLoading || freezesStatus.isLoading,
    error: crashRateStatus.error ?? freezesStatus.error,
    refresh: () => {
      crashRateStatus.refresh();
      freezesStatus.refresh();
    },
  };

  return (
    <MobileSection
      title={TITLE}
      state={state}
      loadErrorTitle={LOAD_ERROR_TITLE}
      loadingLabel={LOADING_LABEL}
      data-test-subj="digitalExperienceMobileStability"
      testSubjPrefix="digitalExperienceMobileStability"
    >
      {({
        crashRate: { points: crashRatePoints, histogram: crashRateHistogram },
        freezes: { points, totals, histogram },
      }) => (
        <>
          <CrashRateChart
            points={crashRatePoints}
            histogram={crashRateHistogram}
            onTimeRangeSelect={setTimeRange}
          />
          <EuiSpacer size="m" />
          <EuiFlexGrid columns={2} gutterSize="m">
            {Object.values(FREEZE_KINDS).map((kind) => (
              <EuiFlexItem key={kind}>
                <FreezesChart
                  kind={kind}
                  points={points}
                  total={totals[kind]}
                  histogram={histogram}
                  onTimeRangeSelect={setTimeRange}
                />
              </EuiFlexItem>
            ))}
          </EuiFlexGrid>
        </>
      )}
    </MobileSection>
  );
}
