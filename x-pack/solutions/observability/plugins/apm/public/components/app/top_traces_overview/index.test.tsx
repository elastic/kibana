/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { FETCH_STATUS } from '../../../hooks/use_fetcher';
import { TopTracesOverview } from '.';
import type { TracesLatencyMapProps } from './latency_map/traces_latency_map';

const RANGE = { start: '2026-01-01T10:00:00.000Z', end: '2026-01-01T10:15:00.000Z' };

const mockSelection: LatencyMapSelection = {
  from: '2026-01-01T10:05:00.000Z',
  to: '2026-01-01T10:10:00.000Z',
  minDuration: 1_000_000_000,
  maxDuration: 3_000_000_000,
};

const SELECTION_SEARCH =
  'latencyMapFrom=2026-01-01T10:05:00.000Z&latencyMapTo=2026-01-01T10:10:00.000Z' +
  '&latencyMapMinDuration=1000000000&latencyMapMaxDuration=3000000000';

const PAGE_SEARCH = 'rangeFrom=now-15m&rangeTo=now&kuery=&environment=ENVIRONMENT_ALL';

const mockUseTracesLatencyMapEnabled = jest.fn<boolean, []>();
const mockUseTimeRange = jest.fn(() => RANGE);
const mockRequest = jest.fn((endpoint: string, options: { params: { query: object } }) =>
  Promise.resolve({ items: [] })
);
let mockTraceGroupsStatus = FETCH_STATUS.SUCCESS;

jest.mock('../../../hooks/use_traces_latency_map_enabled', () => ({
  useTracesLatencyMapEnabled: () => mockUseTracesLatencyMapEnabled(),
}));

// The query of the route, as the router reads it from the location.
jest.mock('../../../hooks/use_apm_params', () => ({
  useApmParams: () => {
    const { search } = jest.requireActual('react-router-dom').useLocation();
    return { query: Object.fromEntries(new URLSearchParams(search)) };
  },
}));

jest.mock('../../../hooks/use_time_range', () => ({
  useTimeRange: () => mockUseTimeRange(),
}));

jest.mock('../../../hooks/use_fallback_to_transactions_fetcher', () => ({
  useFallbackToTransactionsFetcher: () => ({ fallbackToTransactions: false }),
}));

// The request the page would send, made at once and not answered.
jest.mock('../../../hooks/use_progressive_fetcher', () => ({
  useProgressiveFetcher: (callback: (callApmApi: typeof mockRequest) => void) => {
    callback(mockRequest);
    return { status: mockTraceGroupsStatus, data: { items: [] } };
  },
}));

jest.mock('./trace_list', () => ({
  TraceList: ({ selection }: { selection?: LatencyMapSelection }) => (
    <div data-test-subj="traceList" data-selection={JSON.stringify(selection ?? null)} />
  ),
}));

jest.mock('./latency_map/traces_latency_map', () => ({
  TracesLatencyMap: ({
    selection,
    failedOnly,
    isUpdating,
    start,
    end,
    onSelectionChange,
    onFailedOnlyChange,
  }: TracesLatencyMapProps) => (
    <div
      data-test-subj="tracesLatencyMap"
      data-selection={JSON.stringify(selection ?? null)}
      data-failed-only={failedOnly}
      data-updating={isUpdating}
      data-range={`${start}/${end}`}
    >
      <button onClick={() => onSelectionChange(mockSelection)}>select</button>
      <button onClick={() => onSelectionChange(undefined)}>clear</button>
      <button onClick={() => onFailedOnlyChange(!failedOnly)}>errors only</button>
    </div>
  ),
}));

const renderPage = (search = PAGE_SEARCH) => {
  const history = createMemoryHistory({ initialEntries: [`/traces?${search}`] });
  const view = render(
    <Router history={history}>
      <TopTracesOverview />
    </Router>
  );
  return { history, ...view };
};

/** The query of the trace groups request the page last made. */
const getRequestedQuery = () => {
  const [endpoint, options] = mockRequest.mock.calls[mockRequest.mock.calls.length - 1];
  expect(endpoint).toBe('GET /internal/apm/traces');
  return options.params.query;
};

const PAGE_QUERY = { environment: 'ENVIRONMENT_ALL', kuery: '', ...RANGE };

const getSelectionOf = (element: HTMLElement) =>
  JSON.parse(element.getAttribute('data-selection') ?? 'null');

describe('TopTracesOverview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseTimeRange.mockReturnValue(RANGE);
    mockTraceGroupsStatus = FETCH_STATUS.SUCCESS;
  });

  describe('with the latency map off', () => {
    beforeEach(() => mockUseTracesLatencyMapEnabled.mockReturnValue(false));

    it('shows the trace groups and no map', async () => {
      renderPage();
      // The map would have loaded by the time anything else is found.
      expect(await screen.findByTestId('traceList')).toBeInTheDocument();
      expect(screen.queryByTestId('tracesLatencyMap')).not.toBeInTheDocument();
    });

    it('requests the trace groups as it always did', () => {
      renderPage();
      expect(getRequestedQuery()).toEqual(PAGE_QUERY);
    });

    it('takes nothing from a selection in the URL, and leaves the URL as it is', () => {
      const search = `${PAGE_SEARCH}&${SELECTION_SEARCH}&latencyMapFailedOnly=true`;
      const { history } = renderPage(search);

      expect(getRequestedQuery()).toEqual(PAGE_QUERY);
      expect(getSelectionOf(screen.getByTestId('traceList'))).toBeNull();
      expect(history.location.search).toBe(`?${search}`);
    });
  });

  describe('with the latency map on', () => {
    beforeEach(() => mockUseTracesLatencyMapEnabled.mockReturnValue(true));

    it('shows the map above the trace groups, over the time range of the page', async () => {
      renderPage();

      const map = await screen.findByTestId('tracesLatencyMap');
      const inOrder = screen
        .getAllByTestId(/^(tracesLatencyMap|traceList)$/)
        .map((element) => element.getAttribute('data-test-subj'));
      expect(inOrder).toEqual(['tracesLatencyMap', 'traceList']);
      expect(map).toHaveAttribute('data-range', `${RANGE.start}/${RANGE.end}`);
      expect(getSelectionOf(map)).toBeNull();
    });

    it('requests the trace groups as it always did while nothing is selected', async () => {
      renderPage();
      await screen.findByTestId('tracesLatencyMap');
      expect(getRequestedQuery()).toEqual(PAGE_QUERY);
    });

    it('narrows the trace groups to a region selected on the map', async () => {
      const { history } = renderPage();
      await screen.findByTestId('tracesLatencyMap');

      fireEvent.click(screen.getByText('select'));

      expect(getRequestedQuery()).toEqual({
        ...PAGE_QUERY,
        selectionStart: mockSelection.from,
        selectionEnd: mockSelection.to,
        // Microseconds, where the map counts nanoseconds.
        selectionMinDuration: 1_000_000,
        selectionMaxDuration: 3_000_000,
      });
      expect(getSelectionOf(screen.getByTestId('tracesLatencyMap'))).toEqual(mockSelection);
      expect(getSelectionOf(screen.getByTestId('traceList'))).toEqual(mockSelection);
      expect(history.location.search).toBe(`?${PAGE_SEARCH}&${SELECTION_SEARCH}`);
    });

    it('restores the selection of the URL', async () => {
      renderPage(`${PAGE_SEARCH}&${SELECTION_SEARCH}`);

      expect(getSelectionOf(await screen.findByTestId('tracesLatencyMap'))).toEqual(mockSelection);
      expect(getRequestedQuery()).toMatchObject({
        selectionStart: mockSelection.from,
        selectionEnd: mockSelection.to,
      });
    });

    it('shows every trace group again once the selection is cleared', async () => {
      const { history } = renderPage(`${PAGE_SEARCH}&${SELECTION_SEARCH}`);
      await screen.findByTestId('tracesLatencyMap');

      fireEvent.click(screen.getByText('clear'));

      expect(getRequestedQuery()).toEqual(PAGE_QUERY);
      expect(getSelectionOf(screen.getByTestId('traceList'))).toBeNull();
      expect(history.location.search).toBe(`?${PAGE_SEARCH}`);
    });

    it('narrows the trace groups to the failed traces without a region', async () => {
      renderPage();
      const map = await screen.findByTestId('tracesLatencyMap');

      fireEvent.click(screen.getByText('errors only'));

      expect(getRequestedQuery()).toEqual({ ...PAGE_QUERY, selectionFailedOnly: true });
      expect(map).toHaveAttribute('data-failed-only', 'true');

      fireEvent.click(screen.getByText('errors only'));
      expect(getRequestedQuery()).toEqual(PAGE_QUERY);
    });

    it('narrows the trace groups to the failed traces of a region', async () => {
      renderPage(`${PAGE_SEARCH}&${SELECTION_SEARCH}&latencyMapFailedOnly=true`);
      await screen.findByTestId('tracesLatencyMap');

      expect(getRequestedQuery()).toMatchObject({
        selectionStart: mockSelection.from,
        selectionFailedOnly: true,
      });
    });

    it('drops a selection the time range has moved away from', async () => {
      const { history, rerender } = renderPage(`${PAGE_SEARCH}&${SELECTION_SEARCH}`);
      await screen.findByTestId('tracesLatencyMap');

      const later = { start: '2026-01-01T12:00:00.000Z', end: '2026-01-01T12:15:00.000Z' };
      mockUseTimeRange.mockReturnValue(later);
      act(() =>
        rerender(
          <Router history={history}>
            <TopTracesOverview />
          </Router>
        )
      );

      expect(getRequestedQuery()).toEqual({ ...PAGE_QUERY, ...later });
      expect(getSelectionOf(screen.getByTestId('tracesLatencyMap'))).toBeNull();
      expect(history.location.search).toBe(`?${PAGE_SEARCH}`);
    });

    it('tells the map while the trace groups are loading', async () => {
      mockTraceGroupsStatus = FETCH_STATUS.LOADING;
      renderPage();
      expect(await screen.findByTestId('tracesLatencyMap')).toHaveAttribute(
        'data-updating',
        'true'
      );
    });
  });
});
