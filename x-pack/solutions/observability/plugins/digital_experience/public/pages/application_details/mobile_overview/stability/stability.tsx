/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGrid, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FREEZE_KINDS } from '../../../../../common/mobile/fields';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { MobileSection } from '../mobile_section';
import { FreezesChart } from './freezes_chart';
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
 * The application's stability: its ANRs and its hangs over time, side by side. Without freezes,
 * each panel says so, keeping its header and tooltip.
 */
export function Stability({
  freezesState: { freezes: response, ...state },
}: {
  freezesState: MobileFreezesState;
}) {
  const { setTimeRange } = useTimeRange();

  return (
    <MobileSection
      title={TITLE}
      state={{ response, ...state }}
      loadErrorTitle={LOAD_ERROR_TITLE}
      loadingLabel={LOADING_LABEL}
      data-test-subj="digitalExperienceMobileStability"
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
    </MobileSection>
  );
}
