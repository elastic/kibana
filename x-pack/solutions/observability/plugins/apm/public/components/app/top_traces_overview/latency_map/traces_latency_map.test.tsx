/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { HostLoadedLatencyMapProps, LatencyMapSelection } from '@kbn/trace-latency-map';
import { TimeRangeIdContext } from '../../../../context/time_range_id/time_range_id_context';
import { TracesLatencyMap } from './traces_latency_map';
import type { TracesLatencyMapProps } from './traces_latency_map';

const mockMap = jest.fn<null, [HostLoadedLatencyMapProps]>(() => null);
const mockCallApmApi = jest.fn();
let mockTimeZoneSetting = 'Browser';

jest.mock('@kbn/trace-latency-map', () => ({
  HostLoadedLatencyMap: (props: HostLoadedLatencyMapProps) => mockMap(props),
}));

jest.mock('../../../../services/rest/create_call_apm_api', () => ({
  callApmApi: (...args: unknown[]) => mockCallApmApi(...args),
}));

jest.mock('../../../../context/apm_plugin/use_apm_plugin_context', () => ({
  useApmPluginContext: () => ({ core: { uiSettings: { get: () => mockTimeZoneSetting } } }),
}));

const selection: LatencyMapSelection = {
  from: '2026-01-01T10:05:00.000Z',
  to: '2026-01-01T10:10:00.000Z',
  minDuration: 1_000_000_000,
  maxDuration: 3_000_000_000,
};

const defaultProps: TracesLatencyMapProps = {
  environment: 'production',
  kuery: 'service.name: "frontend"',
  start: '2026-01-01T10:00:00.000Z',
  end: '2026-01-01T10:15:00.000Z',
  failedOnly: false,
  onSelectionChange: jest.fn(),
  onFailedOnlyChange: jest.fn(),
  isUpdating: false,
};

const renderMap = (props: Partial<TracesLatencyMapProps> = {}) => {
  const view = render(<TracesLatencyMap {...defaultProps} {...props} />);
  const getMapProps = () => mockMap.mock.calls[mockMap.mock.calls.length - 1][0];
  return { ...view, getMapProps };
};

describe('TracesLatencyMap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTimeZoneSetting = 'Browser';
  });

  it('maps the traces of the time range, a minute to a column at least', () => {
    const { getMapProps } = renderMap();
    const { source, unit, timeResolutionMs } = getMapProps();

    expect(unit).toBe('traces');
    expect(timeResolutionMs).toBe(60_000);
    expect(source.timeRange).toEqual({ from: defaultProps.start, to: defaultProps.end });
    // The map's own ES|QL is not used: nothing of it is given.
    expect(source.indexPattern).toBeUndefined();
    expect(source.filters).toBeUndefined();
  });

  it('loads the map from the APM server with the filters of the page', async () => {
    mockCallApmApi.mockResolvedValue({ min: 1, p90: 2, p95: 3, p99: 4, max: 5, count: 6 });
    const { getMapProps } = renderMap();
    const { loader, source } = getMapProps();
    const { signal } = new AbortController();

    await loader.loadStats(source, { signal });

    expect(mockCallApmApi).toHaveBeenCalledWith('GET /internal/apm/traces/latency_map/stats', {
      signal,
      params: {
        query: {
          environment: 'production',
          kuery: 'service.name: "frontend"',
          start: defaultProps.start,
          end: defaultProps.end,
        },
      },
    });
  });

  it('names a new source when a filter of the page changes, so that the map loads again', () => {
    const { getMapProps, rerender } = renderMap();
    const before = getMapProps().source;

    rerender(<TracesLatencyMap {...defaultProps} />);
    expect(getMapProps().source).toBe(before);

    rerender(<TracesLatencyMap {...defaultProps} kuery="" />);
    expect(getMapProps().source.contextKey).not.toBe(before.contextKey);

    rerender(<TracesLatencyMap {...defaultProps} environment="staging" />);
    expect(getMapProps().source.contextKey).not.toBe(before.contextKey);
  });

  it('names a new source on refresh, which an absolute time range does not show', () => {
    const withTimeRangeId = (timeRangeId: number) => (
      <TimeRangeIdContext.Provider
        value={{
          timeRangeId,
          incrementTimeRangeId: jest.fn(),
          isAutoRefreshPaused: false,
          pauseAutoRefresh: jest.fn(),
          resumeAutoRefresh: jest.fn(),
        }}
      >
        <TracesLatencyMap {...defaultProps} />
      </TimeRangeIdContext.Provider>
    );
    const { rerender } = render(withTimeRangeId(0));
    const getMapProps = () => mockMap.mock.calls[mockMap.mock.calls.length - 1][0];
    const before = getMapProps().source;

    rerender(withTimeRangeId(0));
    expect(getMapProps().source).toBe(before);

    rerender(withTimeRangeId(1));
    expect(getMapProps().source.timeRange).toEqual(before.timeRange);
    expect(getMapProps().source.contextKey).not.toBe(before.contextKey);
  });

  it('gives the map its selection and takes what is selected on it', () => {
    const onSelectionChange = jest.fn();
    const { getMapProps } = renderMap({ selection, onSelectionChange });

    expect(getMapProps().selection).toBe(selection);

    getMapProps().onSelectionCommit(undefined, undefined);
    expect(onSelectionChange).toHaveBeenCalledWith(undefined, undefined);
  });

  it('keeps the errors filter for the page, which narrows the trace groups with it', () => {
    const onFailedOnlyChange = jest.fn();
    const { getMapProps } = renderMap({ failedOnly: true, onFailedOnlyChange });

    expect(getMapProps().failedOnly).toBe(true);

    getMapProps().onFailedOnlyChange?.(false);
    expect(onFailedOnlyChange).toHaveBeenCalledWith(false);
  });

  it('runs the loading line of the map while the trace groups load', () => {
    expect(renderMap({ isUpdating: true }).getMapProps().isUpdating).toBe(true);
  });

  it('shows times in the time zone of Kibana, or of the browser when none is set', () => {
    expect(renderMap().getMapProps().timeZone).toBeUndefined();

    mockTimeZoneSetting = 'America/New_York';
    expect(renderMap().getMapProps().timeZone).toBe('America/New_York');
  });
});
