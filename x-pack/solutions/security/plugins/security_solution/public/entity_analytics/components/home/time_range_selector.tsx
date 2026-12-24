/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { TIME_RANGE_OPTIONS, type TimeRange } from './queries/time_range';

const TIME_RANGE_LEGEND = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.timeRange.legend',
  { defaultMessage: 'Time range' }
);

const TIME_RANGE_BUTTON_LABELS: Record<TimeRange, string> = {
  '24h': i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.timeRange.last24hButtonLabel',
    {
      defaultMessage: 'Last 24h',
    }
  ),
  '7d': i18n.translate('xpack.securitySolution.entityAnalytics.home.timeRange.last7dButtonLabel', {
    defaultMessage: 'Last 7d',
  }),
  '30d': i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.timeRange.last30dButtonLabel',
    {
      defaultMessage: 'Last 30d',
    }
  ),
};

interface TimeRangeSelectorProps {
  timeRange: TimeRange;
  onTimeRangeChange: (timeRange: TimeRange) => void;
}

export const TimeRangeSelector = React.memo<TimeRangeSelectorProps>(
  ({ timeRange, onTimeRangeChange }) => (
    <EuiButtonGroup
      legend={TIME_RANGE_LEGEND}
      options={TIME_RANGE_OPTIONS.map((value) => ({
        id: value,
        label: TIME_RANGE_BUTTON_LABELS[value],
        'data-test-subj': `eaTimeRange-${value}`,
      }))}
      idSelected={timeRange}
      onChange={(id) => onTimeRangeChange(id as TimeRange)}
      buttonSize="compressed"
    />
  )
);

TimeRangeSelector.displayName = 'TimeRangeSelector';
