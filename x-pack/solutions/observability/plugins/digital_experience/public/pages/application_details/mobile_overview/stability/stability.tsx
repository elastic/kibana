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
import { MobileSectionBody, MobileSectionFrame } from '../mobile_section';
import { CrashRateChart } from './crash_rate_chart';
import { FreezesChart } from './freezes_chart';
import type { MobileCrashRateState } from './use_mobile_crash_rate';
import type { MobileFreezesState } from './use_mobile_freezes';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.stability.title', {
  defaultMessage: 'Stability',
});

const CRASH_RATE_LOAD_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.stability.crashRateLoadError',
  { defaultMessage: 'Could not load the crash rate' }
);

const CRASH_RATE_LOADING_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.stability.crashRateLoading',
  { defaultMessage: 'Loading the crash rate' }
);

const FREEZES_LOAD_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.stability.loadError',
  { defaultMessage: 'Could not load the ANRs and hangs' }
);

const FREEZES_LOADING_LABEL = i18n.translate('xpack.digitalExperience.mobile.stability.loading', {
  defaultMessage: 'Loading the ANRs and hangs',
});

/**
 * The application's stability: its crash rate over time, then its ANRs and its hangs side by side.
 * Each panel loads and fails on its own; without data, it says so, keeping its header and tooltip.
 */
export function Stability({
  crashRateState: { crashRate, ...crashRateStatus },
  freezesState: { freezes, ...freezesStatus },
}: {
  crashRateState: MobileCrashRateState;
  freezesState: MobileFreezesState;
}) {
  const { setTimeRange } = useTimeRange();

  return (
    <MobileSectionFrame title={TITLE} data-test-subj="digitalExperienceMobileStability">
      <MobileSectionBody
        state={{ response: crashRate, ...crashRateStatus }}
        loadErrorTitle={CRASH_RATE_LOAD_ERROR_TITLE}
        loadingLabel={CRASH_RATE_LOADING_LABEL}
        testSubjPrefix="digitalExperienceMobileCrashRate"
      >
        {({ points, histogram }) => (
          <CrashRateChart points={points} histogram={histogram} onTimeRangeSelect={setTimeRange} />
        )}
      </MobileSectionBody>
      <EuiSpacer size="m" />
      <MobileSectionBody
        state={{ response: freezes, ...freezesStatus }}
        loadErrorTitle={FREEZES_LOAD_ERROR_TITLE}
        loadingLabel={FREEZES_LOADING_LABEL}
        testSubjPrefix="digitalExperienceMobileStability"
      >
        {({ points, totals, histogram }) => (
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
        )}
      </MobileSectionBody>
    </MobileSectionFrame>
  );
}
