/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiTextColor, useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { CORE_WEB_VITAL, type CoreWebVital } from '../../../../../common/core_web_vitals';
import {
  PAGE_MIN_VITAL_SAMPLES,
  assessCoreWebVitals,
  hasEnoughSamples,
} from '../../../../../common/page_assessment';
import type { TopPage } from '../../../../../common/types/usage';
import { CoreWebVitalsIcon } from '../../../../components/core_web_vitals_badge';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import { NOT_REPORTED, UnknownValue } from './top_page_cells';

const NO_MEASUREMENTS = i18n.translate('xpack.digitalExperience.overview.topPages.noMeasurements', {
  defaultMessage: 'No measurements of this web vital on the page.',
});

const TOO_FEW_SAMPLES = i18n.translate('xpack.digitalExperience.overview.topPages.tooFewSamples', {
  defaultMessage:
    'Fewer than {count} measurements, too few to show: one slow visit would decide it.',
  values: { count: PAGE_MIN_VITAL_SAMPLES },
});

const VITALS = [
  { vital: CORE_WEB_VITAL.lcp, field: 'lcpP75Ms', samplesField: 'lcpSamples' },
  { vital: CORE_WEB_VITAL.inp, field: 'inpP75Ms', samplesField: 'inpSamples' },
  { vital: CORE_WEB_VITAL.cls, field: 'clsP75', samplesField: 'clsSamples' },
] as const satisfies ReadonlyArray<{
  vital: CoreWebVital;
  field: keyof TopPage;
  samplesField: keyof TopPage;
}>;

/** One vital's 75th percentile, colored by its rating, or why it is not shown. */
function VitalValue({
  vital,
  value,
  samples,
}: {
  vital: CoreWebVital;
  value: number | null;
  samples: number | null;
}) {
  if (value === null) {
    return <UnknownValue reason={samples === null ? NOT_REPORTED : NO_MEASUREMENTS} />;
  }
  if (!hasEnoughSamples(samples)) {
    return <UnknownValue reason={TOO_FEW_SAMPLES} />;
  }
  return (
    <WebVitalValue
      vital={vital}
      value={value}
      data-test-subj={`digitalExperienceTopPageVital-${vital}`}
    />
  );
}

/**
 * The Core Web Vitals of a page in one cell: whether it passes, then LCP, INP and CLS at the 75th
 * percentile, each colored by its rating, so the vital that fails it stands out. Compact, LCP is on
 * a line of its own, INP and CLS under it.
 */
export function CoreWebVitalsCell({
  page,
  isCompact = false,
}: {
  page: TopPage;
  isCompact?: boolean;
}) {
  const { fontSize } = useEuiFontSize('xs');
  const { euiTheme } = useEuiTheme();
  const [lcp, ...others] = VITALS.map(({ vital, field, samplesField }) => (
    <span key={vital}>
      <EuiTextColor color="subdued" css={{ fontSize }}>
        {VITAL_LABELS[vital]}
      </EuiTextColor>{' '}
      <VitalValue vital={vital} value={page[field]} samples={page[samplesField]} />
    </span>
  ));
  return (
    <EuiFlexGroup
      gutterSize={isCompact ? 's' : 'm'}
      alignItems="center"
      responsive={false}
      wrap={false}
      css={{ whiteSpace: 'nowrap' }}
    >
      <EuiFlexItem grow={false} css={{ display: 'flex' }}>
        <CoreWebVitalsIcon
          assessment={assessCoreWebVitals(page)}
          data-test-subj="digitalExperienceTopPageAssessment"
        />
      </EuiFlexItem>
      {isCompact ? (
        <EuiFlexItem grow={false} css={{ gap: euiTheme.size.xs }}>
          <div>{lcp}</div>
          <EuiFlexGroup gutterSize="m" responsive={false} wrap={false}>
            {others.map((value) => (
              <EuiFlexItem grow={false} key={value.key}>
                {value}
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </EuiFlexItem>
      ) : (
        [lcp, ...others].map((value) => (
          <EuiFlexItem grow={false} key={value.key}>
            {value}
          </EuiFlexItem>
        ))
      )}
    </EuiFlexGroup>
  );
}
