/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import type { MemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { useLatencyMapState } from './use_latency_map_state';

// The query of the route, as the router reads it from the location.
jest.mock('../../../../hooks/use_apm_params', () => ({
  useApmParams: () => {
    const { search } = jest.requireActual('react-router-dom').useLocation();
    return { query: Object.fromEntries(new URLSearchParams(search)) };
  },
}));

const RANGE = { start: '2026-01-01T10:00:00.000Z', end: '2026-01-01T10:15:00.000Z' };

const selection: LatencyMapSelection = {
  from: '2026-01-01T10:05:00.000Z',
  to: '2026-01-01T10:10:00.000Z',
  minDuration: 1_000_000_000,
  maxDuration: 3_162_277_660.1683793,
};

const SELECTION_SEARCH =
  'latencyMapFrom=2026-01-01T10:05:00.000Z&latencyMapTo=2026-01-01T10:10:00.000Z' +
  '&latencyMapMinDuration=1000000000&latencyMapMaxDuration=3162277660.1683793';

const PAGE_SEARCH = 'rangeFrom=now-15m&rangeTo=now&kuery=';

const renderState = ({
  search = PAGE_SEARCH,
  enabled = true,
  range = RANGE,
}: { search?: string; enabled?: boolean; range?: typeof RANGE } = {}) => {
  const history = createMemoryHistory({ initialEntries: [`/traces?${search}`] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Router history={history}>{children}</Router>
  );
  const view = renderHook((props) => useLatencyMapState(props), {
    wrapper,
    initialProps: { enabled, ...range },
  });
  return { history, ...view };
};

const getParams = (history: MemoryHistory) =>
  Object.fromEntries(new URLSearchParams(history.location.search));

describe('useLatencyMapState', () => {
  it('has no selection on a page that was opened without one', () => {
    const { result } = renderState();
    expect(result.current.selection).toBeUndefined();
    expect(result.current.failedOnly).toBe(false);
  });

  it('reads the selection and the errors filter of the URL', () => {
    const { result } = renderState({
      search: `${PAGE_SEARCH}&${SELECTION_SEARCH}&latencyMapFailedOnly=true`,
    });
    expect(result.current.selection).toEqual(selection);
    expect(result.current.failedOnly).toBe(true);
  });

  it('writes a selection to the URL, beside what the page has there', () => {
    const { result, history } = renderState();

    act(() => result.current.setSelection(selection));

    expect(result.current.selection).toEqual(selection);
    expect(getParams(history)).toEqual({
      rangeFrom: 'now-15m',
      rangeTo: 'now',
      kuery: '',
      latencyMapFrom: selection.from,
      latencyMapTo: selection.to,
      latencyMapMinDuration: '1000000000',
      latencyMapMaxDuration: '3162277660.1683793',
    });
  });

  it('drops the table page when the selection or the errors filter changes', () => {
    const { result, history } = renderState({ search: `${PAGE_SEARCH}&page=2` });

    act(() => result.current.setSelection(selection));
    expect(getParams(history).page).toBeUndefined();

    history.push({ ...history.location, search: `${history.location.search}&page=2` });
    act(() => result.current.setFailedOnly(true));
    expect(getParams(history).page).toBeUndefined();
  });

  it('adds a history entry for a selection: back takes it away', () => {
    const { result, history } = renderState();

    act(() => result.current.setSelection(selection));
    expect(history.length).toBe(2);

    act(() => history.goBack());
    expect(result.current.selection).toBeUndefined();
  });

  it('removes the params of a cleared selection, and leaves no empty ones', () => {
    const { result, history } = renderState({ search: `${PAGE_SEARCH}&${SELECTION_SEARCH}` });

    act(() => result.current.setSelection(undefined));

    expect(result.current.selection).toBeUndefined();
    expect(history.location.search).toBe(`?${PAGE_SEARCH}`);
  });

  it('keeps the errors filter when the selection changes, and the selection when it does', () => {
    const { result } = renderState();

    act(() => result.current.setFailedOnly(true));
    act(() => result.current.setSelection(selection));
    expect(result.current).toMatchObject({ selection, failedOnly: true });

    act(() => result.current.setFailedOnly(false));
    expect(result.current).toMatchObject({ selection, failedOnly: false });
  });

  it('keeps both writes when the map changes the filter and the selection at once', () => {
    const { result } = renderState({
      search: `${PAGE_SEARCH}&${SELECTION_SEARCH}&latencyMapSelectionFailedOnly=true`,
    });
    expect(result.current.selection).toEqual({ ...selection, failedOnly: true });

    // The errors filter takes over the failure a selection said on its own.
    act(() => {
      result.current.setFailedOnly(true);
      result.current.setSelection(selection);
    });

    expect(result.current).toMatchObject({ selection, failedOnly: true });
  });

  it('removes a selection the time range has moved away from, and keeps the errors filter', () => {
    const { result, history, rerender } = renderState({
      search: `${PAGE_SEARCH}&${SELECTION_SEARCH}&latencyMapFailedOnly=true`,
    });
    expect(result.current.selection).toEqual(selection);

    rerender({
      enabled: true,
      start: '2026-01-01T11:00:00.000Z',
      end: '2026-01-01T11:15:00.000Z',
    });

    expect(result.current.selection).toBeUndefined();
    expect(result.current.failedOnly).toBe(true);
    expect(getParams(history)).toEqual({
      rangeFrom: 'now-15m',
      rangeTo: 'now',
      kuery: '',
      latencyMapFailedOnly: 'true',
    });
    // In place: back does not return to a selection that selects nothing.
    expect(history.length).toBe(1);
  });

  it('cuts a selection the time range covers in part to that part', () => {
    const { result, rerender } = renderState({ search: `${PAGE_SEARCH}&${SELECTION_SEARCH}` });

    rerender({
      enabled: true,
      start: '2026-01-01T10:08:00.000Z',
      end: '2026-01-01T10:23:00.000Z',
    });

    // Cut to what the range covers: the window the table counts and the links open.
    expect(result.current.selection).toEqual({ ...selection, from: '2026-01-01T10:08:00.000Z' });
  });

  it('reads nothing and leaves the URL alone while the map is not enabled', () => {
    const search = `${PAGE_SEARCH}&${SELECTION_SEARCH}&latencyMapFailedOnly=true`;
    const { result, history } = renderState({
      search,
      enabled: false,
      range: { start: '2026-01-01T11:00:00.000Z', end: '2026-01-01T11:15:00.000Z' },
    });

    expect(result.current.selection).toBeUndefined();
    expect(result.current.failedOnly).toBe(false);
    expect(history.location.search).toBe(`?${search}`);
  });
});
