/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { EuiFlexItem } from '@elastic/eui';
import type { DataView } from '@kbn/data-views-plugin/public';
import { SiemSearchBar } from '../../../common/components/search_bar';
import { InputsModelId } from '../../../common/store/inputs/constants';
import type { TimeRange } from './queries/time_range';
import { TimeRangeSelector } from './time_range_selector';

interface Props {
  dataView: DataView;
  timeRange: TimeRange;
  onTimeRangeChange: (timeRange: TimeRange) => void;
}

export const EntitySearchBar: React.FC<Props> = ({ dataView, timeRange, onTimeRangeChange }) => {
  // The search bar renders the ranges between the query input and the Refresh button. Its props
  // are compared by reference, so the function only changes with the range.
  const renderTimeRange = useCallback(
    () => (
      <EuiFlexItem grow={false}>
        <TimeRangeSelector timeRange={timeRange} onTimeRangeChange={onTimeRangeChange} />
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
