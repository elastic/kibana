/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { useLatencyMapSelection } from './use_latency_map_selection';

const range = { start: '2026-01-01T00:00:00.000Z', end: '2026-01-01T01:00:00.000Z' };

const selection: LatencyMapSelection = {
  from: '2026-01-01T00:10:00.000Z',
  to: '2026-01-01T00:40:00.000Z',
  minDuration: 1_500_500,
  maxDuration: 2_000_000,
};

describe('useLatencyMapSelection', () => {
  it('narrows nothing without a selection', () => {
    const { result } = renderHook(() => useLatencyMapSelection(range));

    expect(result.current.window).toEqual(range);
    expect(result.current.transactionsSelection).toBeUndefined();
  });

  it('is the window of the selection, ending before its last millisecond, and its durations in microseconds', () => {
    const { result } = renderHook(() => useLatencyMapSelection(range));
    act(() => result.current.setSelection(selection));

    expect(result.current.window).toEqual({
      start: selection.from,
      end: '2026-01-01T00:39:59.999Z',
    });
    expect(result.current.transactionsSelection).toEqual({
      minDuration: 1500.5,
      maxDuration: 2000,
    });
  });

  it('keeps the failed transactions alone, with or without a region', () => {
    const { result } = renderHook(() => useLatencyMapSelection(range));
    act(() => result.current.setFailedOnly(true));

    expect(result.current.window).toEqual(range);
    expect(result.current.transactionsSelection).toEqual({ failedOnly: true });

    act(() => result.current.setSelection({ ...selection, failedOnly: true }));
    expect(result.current.transactionsSelection).toMatchObject({ failedOnly: true });
  });

  it('cuts a selection to the part of it the range covers, and keeps the end of the range', () => {
    const { result, rerender } = renderHook((props) => useLatencyMapSelection(props), {
      initialProps: range,
    });
    act(() => result.current.setSelection(selection));

    rerender({ start: '2026-01-01T00:20:00.000Z', end: '2026-01-01T00:30:00.000Z' });

    expect(result.current.selection).toMatchObject({
      from: '2026-01-01T00:20:00.000Z',
      to: '2026-01-01T00:30:00.000Z',
    });
    expect(result.current.window).toEqual({
      start: '2026-01-01T00:20:00.000Z',
      end: '2026-01-01T00:30:00.000Z',
    });
  });

  it('drops a selection the range has left behind and keeps the errors filter', () => {
    const { result, rerender } = renderHook((props) => useLatencyMapSelection(props), {
      initialProps: range,
    });
    act(() => {
      result.current.setSelection(selection);
      result.current.setFailedOnly(true);
    });

    rerender({ start: '2026-01-01T02:00:00.000Z', end: '2026-01-01T03:00:00.000Z' });

    expect(result.current.selection).toBeUndefined();
    expect(result.current.failedOnly).toBe(true);
    expect(result.current.transactionsSelection).toEqual({ failedOnly: true });
  });

  it('clears the selection and the errors filter together', () => {
    const { result } = renderHook(() => useLatencyMapSelection(range));
    act(() => {
      result.current.setSelection(selection);
      result.current.setFailedOnly(true);
    });
    act(() => result.current.clear());

    expect(result.current.selection).toBeUndefined();
    expect(result.current.failedOnly).toBe(false);
    expect(result.current.transactionsSelection).toBeUndefined();
  });
});
