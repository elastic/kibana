/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { chunk } from 'lodash';
import { EuiFlexGrid, EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { FREEZE_KINDS } from '../../../../../common/mobile/fields';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { useTimeRange } from '../../../../hooks/use_time_range';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { MobileSectionBody, MobileSectionFrame } from '../mobile_section';
import { AnrRateChart } from './anr_rate_chart';
import { CrashRateChart } from './crash_rate_chart';
import { DeviceAnrTable } from './device_anr_table';
import { ANR_NOT_REPORTED, HANG_NOT_REPORTED } from './freeze_rate_labels';
import { FreezeRates } from './freeze_rates';
import { FreezesChart } from './freezes_chart';
import { HangDurationsChart } from './hang_durations_chart';
import type { MobileCrashRateState } from './use_mobile_crash_rate';
import type { MobileFreezeRatesState } from './use_mobile_freeze_rates';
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

const FREEZE_RATES_LOAD_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.stability.freezeRatesLoadError',
  { defaultMessage: 'Could not load the freeze rates' }
);

const FREEZE_RATES_LOADING_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.stability.freezeRatesLoading',
  { defaultMessage: 'Loading the freeze rates' }
);

/**
 * The application's stability: its crash rate over time, its ANRs and its hangs side by side, then
 * the freeze rates of the platforms with users. Each panel loads and fails on its own; without
 * data, it says so, keeping its header and tooltip.
 */
export function Stability({
  crashRateState: { crashRate, ...crashRateStatus },
  freezesState: { freezes, ...freezesStatus },
  freezeRatesState: { freezeRates, ...freezeRatesStatus },
}: {
  crashRateState: MobileCrashRateState;
  freezesState: MobileFreezesState;
  freezeRatesState: MobileFreezeRatesState;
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
      <EuiSpacer size="m" />
      <MobileSectionBody
        state={{ response: freezeRates, ...freezeRatesStatus }}
        loadErrorTitle={FREEZE_RATES_LOAD_ERROR_TITLE}
        loadingLabel={FREEZE_RATES_LOADING_LABEL}
        testSubjPrefix="digitalExperienceMobileFreezeRates"
      >
        {(response) => <FreezeRatesContent {...response} onTimeRangeSelect={setTimeRange} />}
      </MobileSectionBody>
    </MobileSectionFrame>
  );
}

/**
 * The freeze rates, then the charts of each platform with users; nothing without any. A platform
 * whose SDK reports none of its freezes says so instead of showing a 0% it can't measure.
 */
function FreezeRatesContent({
  anr,
  hang,
  devices,
  hangDurations,
  hangThresholds,
  onTimeRangeSelect,
}: MobileFreezeRatesResponse & { onTimeRangeSelect: TimeRangeSelect }) {
  const hasAndroid = anr.hasUsers;
  const hasIos = hang.users > 0 || hang.sessions > 0;
  if (!hasAndroid && !hasIos) {
    return null;
  }
  const showsAndroid = hasAndroid && anr.isReported;
  const showsIos = hasIos && hang.isReported;
  const panels = [
    ...(showsAndroid
      ? [<AnrRateChart key="anrRate" anr={anr} onTimeRangeSelect={onTimeRangeSelect} />]
      : []),
    ...(showsAndroid && devices.length > 0
      ? [<DeviceAnrTable key="deviceAnrRates" devices={devices} />]
      : []),
    ...(showsIos
      ? [
          <HangDurationsChart
            key="hangDurations"
            hangDurations={hangDurations}
            hangThresholds={hangThresholds}
          />,
        ]
      : []),
  ];

  return (
    <>
      {hasAndroid && !anr.isReported && (
        <>
          <KbnInfoCallout
            size="s"
            title={ANR_NOT_REPORTED}
            data-test-subj="digitalExperienceMobileAnrNotReported"
          />
          <EuiSpacer size="m" />
        </>
      )}
      {hasIos && !hang.isReported && (
        <>
          <KbnInfoCallout
            size="s"
            title={HANG_NOT_REPORTED}
            data-test-subj="digitalExperienceMobileHangNotReported"
          />
          <EuiSpacer size="m" />
        </>
      )}
      {(showsAndroid || showsIos) && (
        <>
          <FreezeRates anr={anr} hang={hang} showsAndroid={showsAndroid} showsIos={showsIos} />
          <EuiSpacer size="m" />
        </>
      )}
      {/* Two a row, and a panel alone in its row takes all of it rather than leaving half empty */}
      <EuiFlexGroup direction="column" gutterSize="m">
        {chunk(panels, 2).map((row) => (
          <EuiFlexGroup key={row.map(({ key }) => key).join()} gutterSize="m">
            {row.map((panel) => (
              <EuiFlexItem key={panel.key}>{panel}</EuiFlexItem>
            ))}
          </EuiFlexGroup>
        ))}
      </EuiFlexGroup>
    </>
  );
}
