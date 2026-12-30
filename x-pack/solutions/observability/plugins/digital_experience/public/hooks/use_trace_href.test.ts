/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { LOCAL_INDICES } from '../../common/indices';
import { useIndices } from './use_indices';
import { useKibanaServices } from './use_kibana_services';
import { useProjectRouting } from './use_project_routing';
import { useTraceDiscoverHref, useTraceHref } from './use_trace_href';

jest.mock('./use_indices');
jest.mock('./use_kibana_services');
jest.mock('./use_project_routing');

const TRACE_ID = 'a'.repeat(32);
const REQUEST = { startTime: '2021-01-18T12:30:00.000Z', durationMs: 1_000 };
// Five minutes either side of the request, which is a second long
const FROM = '2021-01-18T12:25:00.000Z';
const TO = '2021-01-18T12:35:01.000Z';

const getRedirectUrl = jest.fn(() => '/app/discover#/?trace');

const mockServices = ({
  apm = true,
  discover = true,
  locator = true,
}: { apm?: boolean; discover?: boolean; locator?: boolean } = {}) => {
  jest.mocked(useKibanaServices).mockReturnValue({
    application: {
      capabilities: { apm: { show: apm }, discover_v2: { show: discover } },
      getUrlForApp: (_appId: string, { path }: { path: string }) => `/app/apm${path}`,
    },
    share: {
      url: {
        locators: {
          get: (id: string) => (locator && id === DISCOVER_APP_LOCATOR ? { getRedirectUrl } : null),
        },
      },
    },
  } as unknown as ReturnType<typeof useKibanaServices>);
};

const mockCrossProjectSearch = (isCrossProjectSearch: boolean) =>
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch });

beforeEach(() => {
  jest.clearAllMocks();
  mockServices();
  mockCrossProjectSearch(false);
  jest.mocked(useProjectRouting).mockReturnValue('_alias:*');
});

describe('useTraceHref', () => {
  it("opens the trace in APM around the request's time, widened by the margin of a trace", () => {
    const { result } = renderHook(() => useTraceHref());

    const href = result.current(TRACE_ID, REQUEST);

    expect(href).toBe(
      `/app/apm/link-to/trace/${TRACE_ID}?${new URLSearchParams({ rangeFrom: FROM, rangeTo: TO })}`
    );
  });

  it('has no link without a trace, or where the user cannot open APM', () => {
    expect(renderHook(() => useTraceHref()).result.current(null, REQUEST)).toBeUndefined();

    mockServices({ apm: false });
    expect(renderHook(() => useTraceHref()).result.current(TRACE_ID, REQUEST)).toBeUndefined();
  });
});

describe('useTraceDiscoverHref', () => {
  it("lists the spans of the trace in Discover around the request's time, in the indices they were counted in", () => {
    const { result } = renderHook(() => useTraceDiscoverHref());

    expect(result.current(TRACE_ID, { ...REQUEST, traceIndices: 'custom-spans-*' })).toBe(
      '/app/discover#/?trace'
    );
    expect(getRedirectUrl).toHaveBeenCalledWith({
      query: {
        esql: `FROM custom-spans-*,traces-*.otel-*\n| WHERE trace.id == "${TRACE_ID}"\n| SORT @timestamp ASC`,
      },
      timeRange: { from: FROM, to: TO },
    });
  });

  it("routes the spans to the space's projects under cross-project search, and nowhere else", () => {
    mockCrossProjectSearch(true);
    renderHook(() => useTraceDiscoverHref()).result.current(TRACE_ID, REQUEST);
    expect(getRedirectUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: {
          esql: `SET project_routing = "_alias:*";\nFROM traces-*.otel-*\n| WHERE trace.id == "${TRACE_ID}"\n| SORT @timestamp ASC`,
        },
      })
    );

    mockCrossProjectSearch(false);
    renderHook(() => useTraceDiscoverHref()).result.current(TRACE_ID, REQUEST);
    expect(getRedirectUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: { esql: expect.not.stringContaining('project_routing') },
      })
    );
  });

  it('has no link without a trace or a start, or where Discover is not available', () => {
    const { result } = renderHook(() => useTraceDiscoverHref());
    expect(result.current(null, REQUEST)).toBeUndefined();
    expect(result.current(TRACE_ID, { startTime: 'soon', durationMs: 1 })).toBeUndefined();

    mockServices({ discover: false });
    expect(
      renderHook(() => useTraceDiscoverHref()).result.current(TRACE_ID, REQUEST)
    ).toBeUndefined();

    mockServices({ locator: false });
    expect(
      renderHook(() => useTraceDiscoverHref()).result.current(TRACE_ID, REQUEST)
    ).toBeUndefined();
  });
});
