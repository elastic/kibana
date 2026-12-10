/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useDateRange } from './use_date_range';
import { useTimeRange } from './use_time_range';

jest.mock('./use_time_range');

const NOW = Date.parse('2026-03-10T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

const mockRange = (rangeFrom: string, rangeTo: string) =>
  jest
    .mocked(useTimeRange)
    .mockReturnValue({ timeRange: { rangeFrom, rangeTo } } as ReturnType<typeof useTimeRange>);

describe('useDateRange', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves a relative range to its start and end', () => {
    mockRange('now-24h', 'now');

    const { result } = renderHook(() => useDateRange());

    expect(result.current).toEqual({ start: NOW - 24 * HOUR_MS, end: NOW });
  });

  it('starts and ends now for a range that is not valid', () => {
    mockRange('not a date', 'now');

    const { result } = renderHook(() => useDateRange());

    expect(result.current).toEqual({ start: NOW, end: NOW });
  });
});
