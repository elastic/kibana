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
import { useTimeRange } from '../../../../hooks/use_time_range';
import { MobileSection } from '../mobile_section';
import { useMobileFreezesDiscoverHrefs } from '../use_mobile_discover_href';
import { AnrRateChart } from './anr_rate_chart';
import { DeviceAnrTable } from './device_anr_table';
import { FreezeRates } from './freeze_rates';
import { FreezesChart } from './freezes_chart';
import { HangDurationsChart } from './hang_durations_chart';
import type { MobileFreezeRatesState } from './use_mobile_freeze_rates';
import type { MobileFreezesState } from './use_mobile_freezes';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.stability.title', {
  defaultMessage: 'Stability',
});

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.stability.loadError', {
  defaultMessage: 'Could not load the ANRs and hangs',
});

const LOADING_LABEL = i18n.translate('xpack.digitalExperience.mobile.stability.loading', {
  defaultMessage: 'Loading the ANRs and hangs',
});

/**
 * The application's stability: its freeze rates, its ANRs and its hangs over time side by side,
 * the Android ANR rate per day and device model, and how long the iOS hangs lasted. Without
 * freezes, each freezes panel says so, keeping its header and tooltip.
 */
export function Stability({
  serviceName,
  freezesState,
  freezeRatesState,
}: {
  serviceName: string;
  freezesState: MobileFreezesState;
  freezeRatesState: MobileFreezeRatesState;
}) {
  const { setTimeRange } = useTimeRange();
  const discoverHrefs = useMobileFreezesDiscoverHrefs(serviceName);
  const { freezes, freezeRates } = { ...freezesState, ...freezeRatesState };
  const state = {
    response: freezes && freezeRates ? { freezes, freezeRates } : undefined,
    isLoading: freezesState.isLoading || freezeRatesState.isLoading,
    error: freezesState.error ?? freezeRatesState.error,
    refresh: () => {
      freezesState.refresh();
      freezeRatesState.refresh();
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
      {({ freezes: { points, totals, histogram }, freezeRates: rates }) => {
        const hasAndroid = rates.anr.rate !== null;
        const hasHangs = rates.hang.userRate !== null;
        return (
          <>
            <FreezeRates anr={rates.anr} hang={rates.hang} />
            <EuiSpacer size="m" />
            <EuiFlexGrid columns={2} gutterSize="m">
              {Object.values(FREEZE_KINDS).map((kind) => (
                <EuiFlexItem key={kind}>
                  <FreezesChart
                    kind={kind}
                    points={points}
                    total={totals[kind]}
                    histogram={histogram}
                    discoverHref={discoverHrefs[kind]}
                    onTimeRangeSelect={setTimeRange}
                  />
                </EuiFlexItem>
              ))}
              {hasAndroid && (
                <EuiFlexItem>
                  <AnrRateChart anr={rates.anr} />
                </EuiFlexItem>
              )}
              {rates.devices.length > 0 && (
                <EuiFlexItem>
                  <DeviceAnrTable devices={rates.devices} />
                </EuiFlexItem>
              )}
              {hasHangs && (
                <EuiFlexItem>
                  <HangDurationsChart
                    hangDurations={rates.hangDurations}
                    hangThresholds={rates.hangThresholds}
                  />
                </EuiFlexItem>
              )}
            </EuiFlexGrid>
          </>
        );
      }}
    </MobileSection>
  );
}
