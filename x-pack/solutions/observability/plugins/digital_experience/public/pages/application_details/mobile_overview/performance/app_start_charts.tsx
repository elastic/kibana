/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { StartType } from '../../../../../common/mobile/app_starts';
import type { HistogramBuckets } from '../../../../../common/types/applications';
import type { MobileAppStartPoint } from '../../../../../common/types/mobile';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { formatDurationMs } from '../../../../utils/format_duration';
import {
  APP_START_DESCRIPTIONS,
  APP_START_TITLES,
  NO_STARTS_OF_TYPE,
  appStartCountLabel,
} from '../app_start_labels';
import { MobileLineChart } from '../mobile_line_chart';

const CHART_TITLES: Readonly<Record<StartType, string>> = {
  cold: i18n.translate('xpack.digitalExperience.mobile.performance.coldStartChart', {
    defaultMessage: 'Avg. cold start over time',
  }),
  warm: i18n.translate('xpack.digitalExperience.mobile.performance.warmStartChart', {
    defaultMessage: 'Avg. warm start over time',
  }),
};

const CHART_TEST_SUBJECTS: Readonly<Record<StartType, string>> = {
  cold: 'digitalExperienceMobileColdStartChart',
  warm: 'digitalExperienceMobileWarmStartChart',
};

/** A bucket's average and the starts it averages; a `null` average draws a gap. */
interface AppStartDatum {
  timestamp: number;
  avg: number | null;
  count: number;
}

/** The average of one start type over time, with each bucket's starts in its tooltip. */
export function AppStartChart({
  type,
  points,
  histogram,
  onTimeRangeSelect,
}: {
  type: StartType;
  points: MobileAppStartPoint[];
  histogram: HistogramBuckets;
  onTimeRangeSelect: TimeRangeSelect;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const lineColors: Readonly<Record<StartType, string>> = {
    cold: euiTheme.colors.vis.euiColorVis0,
    warm: euiTheme.colors.vis.euiColorVis1,
  };
  const data = useMemo(
    () =>
      points.map(({ timestamp, [type]: { avg, count } }): AppStartDatum => ({
        timestamp,
        avg,
        count,
      })),
    [points, type]
  );
  const tooltipFooter = useCallback(
    ({ count }: AppStartDatum) => appStartCountLabel(type, count),
    [type]
  );

  return (
    <MobileLineChart
      data-test-subj={CHART_TEST_SUBJECTS[type]}
      title={CHART_TITLES[type]}
      tooltip={APP_START_DESCRIPTIONS[type]}
      hasData={data.some(({ count }) => count > 0)}
      emptyMessage={NO_STARTS_OF_TYPE[type]}
      data={data}
      histogram={histogram}
      onTimeRangeSelect={onTimeRangeSelect}
      seriesId={`${type}Start`}
      seriesName={APP_START_TITLES[type]}
      yAccessor="avg"
      color={lineColors[type]}
      yAxisId={`${type}StartAxis`}
      formatValue={formatDurationMs}
      tooltipFooter={tooltipFooter}
      tooltipFooterTestSubj="digitalExperienceMobileAppStartCount"
    />
  );
}
