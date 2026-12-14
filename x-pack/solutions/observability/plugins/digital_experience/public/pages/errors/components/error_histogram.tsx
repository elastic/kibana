/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { BarSeries, Chart, ScaleType, Settings, Tooltip, type PartialTheme } from '@elastic/charts';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { ApplicationErrorsResponse } from '../../../../common/types/errors';
import { useFormatters } from '../../../hooks/use_formatters';
import { OCCURRENCES_LABEL } from '../../../labels';

const CHART_SIZE = { width: 120, height: 32 };

// Nothing but the bars: the table around the chart says what they are.
const SPARKLINE_THEME: PartialTheme = {
  chartMargins: { left: 0, right: 0, top: 2, bottom: 0 },
  chartPaddings: { left: 0, right: 0, top: 0, bottom: 0 },
};

/** The occurrences of one error group per bucket of the time range, as a small bar chart. */
export function ErrorHistogram({
  histogram,
  range,
  errorType,
}: {
  histogram: number[];
  range: ApplicationErrorsResponse['histogramRange'];
  /** Names the chart for assistive technology. */
  errorType: string;
}) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, timeZone } = useFormatters();
  const { data, xDomain } = useMemo(() => {
    const min = Date.parse(range.start);
    const max = Date.parse(range.end);
    const interval = (max - min) / histogram.length;
    return {
      data: histogram.map((count, index) => ({ timestamp: min + index * interval, count })),
      xDomain: { min, max, minInterval: interval },
    };
  }, [histogram, range]);

  return (
    <div data-test-subj="digitalExperienceErrorHistogram">
      <Chart size={CHART_SIZE}>
        <Settings
          baseTheme={baseTheme}
          theme={SPARKLINE_THEME}
          showLegend={false}
          locale={i18n.getLocale()}
          xDomain={xDomain}
          ariaLabel={i18n.translate('xpack.digitalExperience.errors.table.histogramAriaLabel', {
            defaultMessage: 'Occurrences of {errorType} over time',
            values: { errorType },
          })}
        />
        <Tooltip headerFormatter={({ value }) => formatDate(value)} />
        <BarSeries
          id="occurrences"
          name={OCCURRENCES_LABEL}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="timestamp"
          yAccessors={['count']}
          color={euiTheme.colors.danger}
          data={data}
          timeZone={timeZone}
          enableHistogramMode
        />
      </Chart>
    </div>
  );
}
