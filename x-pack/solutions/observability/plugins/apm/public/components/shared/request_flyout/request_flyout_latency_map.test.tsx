/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LatencyMapProps } from '@kbn/trace-latency-map';
import { render } from '@testing-library/react';
import React from 'react';
import { TimeRangeIdContext } from '../../../context/time_range_id/time_range_id_context';
import { RequestFlyoutLatencyMap } from './latency_map';
import { RequestFlyoutContextProvider } from './request_flyout_context';
import { TEST_CONTEXT } from './test_utils';

const mockMap = jest.fn<null, [LatencyMapProps]>(() => null);

jest.mock('@kbn/trace-latency-map', () => ({
  LatencyMap: (props: LatencyMapProps) => mockMap(props),
}));

jest.mock('../../../context/apm_plugin/use_apm_plugin_context', () => ({
  useApmPluginContext: () => ({
    core: { uiSettings: { get: () => 'Browser' } },
    data: { search: { esql: jest.fn() } },
  }),
}));

jest.mock('../../../hooks/use_adhoc_apm_data_view', () => ({
  useAdHocApmDataView: () => ({ apmIndices: { span: 'traces-apm*' } }),
}));

function Harness({ timeRangeId }: { timeRangeId: number }) {
  return (
    <TimeRangeIdContext.Provider
      value={{
        timeRangeId,
        incrementTimeRangeId: () => undefined,
        isAutoRefreshPaused: false,
        pauseAutoRefresh: () => undefined,
        resumeAutoRefresh: () => undefined,
      }}
    >
      <RequestFlyoutContextProvider value={TEST_CONTEXT}>
        <RequestFlyoutLatencyMap />
      </RequestFlyoutContextProvider>
    </TimeRangeIdContext.Provider>
  );
}

describe('RequestFlyoutLatencyMap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reloads on refresh without the absolute time range changing', () => {
    const { rerender } = render(<Harness timeRangeId={0} />);
    const before = mockMap.mock.calls[mockMap.mock.calls.length - 1][0].source;

    rerender(<Harness timeRangeId={1} />);
    const after = mockMap.mock.calls[mockMap.mock.calls.length - 1][0].source;

    expect(after.timeRange).toEqual(before.timeRange);
    expect(before.contextKey).toBe('0');
    expect(after.contextKey).toBe('1');
  });

  it('keeps the drag, which narrows the tables, and turns the click off', () => {
    render(<Harness timeRangeId={0} />);

    expect(mockMap.mock.calls[0][0].interactions).toEqual({ click: false, drag: true });
  });
});
