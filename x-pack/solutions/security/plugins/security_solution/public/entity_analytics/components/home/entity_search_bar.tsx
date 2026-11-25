/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect } from 'react';
import { EuiButtonGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataView } from '@kbn/data-views-plugin/public';
import { SiemSearchBar } from '../../../common/components/search_bar';
import { useDeepEqualSelector } from '../../../common/hooks/use_selector';
import { inputsSelectors } from '../../../common/store/inputs';
import { InputsModelId } from '../../../common/store/inputs/constants';
import { useAllEntitiesOptions } from '../../prototype/all_entities_options';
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

interface Props {
  dataView: DataView;
  timeRange: TimeRange;
  onTimeRangeChange: (timeRange: TimeRange) => void;
}

const HOUR_MS = 3_600_000;

/** The preset range closest to a picked one: the page's queries only know the three presets. */
const toPresetRange = (from: string, to: string): TimeRange => {
  const hours = (Date.parse(to) - Date.parse(from)) / HOUR_MS;
  if (!(hours > 36)) return '24h';
  return hours <= 10 * 24 ? '7d' : '30d';
};

/**
 * EA vision prototype (v.1): the search bar with the standard Kibana date picker. The picked
 * range is snapped to the closest preset, which the tiles and the table query.
 */
const EntitySearchBarWithDatePicker: React.FC<Props> = ({
  dataView,
  timeRange,
  onTimeRangeChange,
}) => {
  const { from, to } = useDeepEqualSelector(inputsSelectors.globalTimeRangeSelector);
  const preset = toPresetRange(from, to);
  useEffect(() => {
    if (preset !== timeRange) onTimeRangeChange(preset);
  }, [preset, timeRange, onTimeRangeChange]);

  return <SiemSearchBar dataView={dataView} id={InputsModelId.global} displayStyle="inPage" />;
};

export const EntitySearchBar: React.FC<Props> = (props) => {
  const { kibanaDatePicker } = useAllEntitiesOptions();
  return kibanaDatePicker ? (
    <EntitySearchBarWithDatePicker {...props} />
  ) : (
    <EntitySearchBarWithPresets {...props} />
  );
};

const EntitySearchBarWithPresets: React.FC<Props> = ({
  dataView,
  timeRange,
  onTimeRangeChange,
}) => {
  // The search bar renders the ranges between the query input and the Refresh button. Its props
  // are compared by reference, so the function only changes with the range.
  const renderTimeRange = useCallback(
    () => (
      <EuiFlexItem grow={false}>
        <EuiButtonGroup
          legend={TIME_RANGE_LEGEND}
          options={TIME_RANGE_OPTIONS.map((v) => ({
            id: v,
            label: TIME_RANGE_BUTTON_LABELS[v],
            'data-test-subj': `eaTimeRange-${v}`,
          }))}
          idSelected={timeRange}
          onChange={(id) => onTimeRangeChange(id as TimeRange)}
          buttonSize="compressed"
        />
      </EuiFlexItem>
    ),
    [timeRange, onTimeRangeChange]
  );

  return (
    <SiemSearchBar
      dataView={dataView}
      id={InputsModelId.global}
      displayStyle="inPage"
      hideDatePicker
      renderQueryInputAppend={renderTimeRange}
    />
  );
};
