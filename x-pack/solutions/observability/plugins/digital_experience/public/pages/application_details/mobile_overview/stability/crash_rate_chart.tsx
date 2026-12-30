/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { MIN_BUCKET_SESSIONS } from '../../../../../common/mobile/releases';
import type { HistogramBuckets } from '../../../../../common/types/applications';
import type { MobileCrashRatePoint } from '../../../../../common/types/mobile';
import { useFormatters } from '../../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { crashRateYDomain } from '../crash_rate_domain';
import { MobileLineChart } from '../mobile_line_chart';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.stability.crashRateTitle', {
  defaultMessage: 'Crash rate over time',
});

const SERIES_NAME = i18n.translate(
  'xpack.digitalExperience.mobile.stability.crashRateSeriesLabel',
  {
    defaultMessage: 'Crash rate',
  }
);

const TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.stability.crashRateTooltip', {
  defaultMessage:
    'Share of distinct sessions (session.id) with a native crash reported by EDOT Android or EDOT iOS in each time bucket. Time buckets with fewer than {minBucketSessions} sessions are left out. ANRs, hangs, handled exceptions and fatal JavaScript errors are not counted as crashes.',
  values: { minBucketSessions: MIN_BUCKET_SESSIONS },
});

const EMPTY = i18n.translate('xpack.digitalExperience.mobile.stability.crashRateEmptyDescription', {
  defaultMessage:
    'No time bucket has enough sessions to show a crash rate over time: it takes {minBucketSessions} sessions in a time bucket.',
  values: { minBucketSessions: MIN_BUCKET_SESSIONS },
});

const crashedSessionsLabel = (
  crashedSessions: number,
  sessions: number,
  formatNumber: (value: number) => string
): string =>
  i18n.translate('xpack.digitalExperience.mobile.stability.crashedSessionsDetail', {
    defaultMessage:
      '{crashed} of {total} {sessions, plural, one {session} other {sessions}} crashed',
    values: {
      crashed: formatNumber(crashedSessions),
      total: formatNumber(sessions),
      sessions,
    },
  });

/** The application's session crash rate over time, on a zoomed two-decimal percent axis. */
export function CrashRateChart({
  points,
  histogram,
  onTimeRangeSelect,
}: {
  points: MobileCrashRatePoint[];
  histogram: HistogramBuckets;
  onTimeRangeSelect: TimeRangeSelect;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const { formatNumber, formatPrecisePercent } = useFormatters();
  const tooltipFooter = useCallback(
    ({ crashedSessions, sessions }: MobileCrashRatePoint) =>
      sessions > 0 ? crashedSessionsLabel(crashedSessions, sessions, formatNumber) : null,
    [formatNumber]
  );
  const yDomain = useMemo(
    () => crashRateYDomain(points.map(({ crashRate }) => crashRate)),
    [points]
  );

  return (
    <MobileLineChart
      data-test-subj="digitalExperienceMobileCrashRateChart"
      title={TITLE}
      tooltip={TOOLTIP}
      hasData={points.some(({ crashRate }) => crashRate !== null)}
      emptyMessage={EMPTY}
      data={points}
      histogram={histogram}
      onTimeRangeSelect={onTimeRangeSelect}
      seriesId="crashRate"
      seriesName={SERIES_NAME}
      yAccessor="crashRate"
      color={euiTheme.colors.vis.euiColorVis0}
      yAxisId="crashRateAxis"
      yDomain={yDomain}
      formatValue={formatPrecisePercent}
      tooltipFooter={tooltipFooter}
      tooltipFooterTestSubj="digitalExperienceMobileCrashRateSessions"
    />
  );
}
