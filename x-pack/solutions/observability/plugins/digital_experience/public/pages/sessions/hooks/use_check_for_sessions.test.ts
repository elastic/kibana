/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useApiClient } from '../../../hooks/use_api_client';
import { RUN_FOLLOW_UP_MS, useCheckForSessions } from './use_check_for_sessions';

jest.mock('../../../hooks/use_api_client');

describe('useCheckForSessions', () => {
  const fetch = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
  });

  it('reads the status now, and once more after a run it started', async () => {
    fetch.mockResolvedValue({ started: true });
    const onRefreshStatus = jest.fn();
    const { result } = renderHook(() => useCheckForSessions(onRefreshStatus));

    await act(async () => result.current());
    expect(onRefreshStatus).toHaveBeenCalledTimes(1);

    await act(async () => jest.advanceTimersByTime(RUN_FOLLOW_UP_MS));
    expect(onRefreshStatus).toHaveBeenCalledTimes(2);
  });

  it('reads it only now when no run started', async () => {
    fetch.mockResolvedValue({ started: false });
    const onRefreshStatus = jest.fn();
    const { result } = renderHook(() => useCheckForSessions(onRefreshStatus));

    await act(async () => result.current());
    await act(async () => jest.advanceTimersByTime(2 * RUN_FOLLOW_UP_MS));

    expect(onRefreshStatus).toHaveBeenCalledTimes(1);
  });

  it('reads no status for a run that answers after the tab was left', async () => {
    let answer: (value: { started: boolean }) => void = () => {};
    fetch.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    const onRefreshStatus = jest.fn();
    const { result, unmount } = renderHook(() => useCheckForSessions(onRefreshStatus));

    act(() => result.current());
    unmount();
    await act(async () => answer({ started: true }));
    await act(async () => jest.advanceTimersByTime(2 * RUN_FOLLOW_UP_MS));

    expect(onRefreshStatus).toHaveBeenCalledTimes(1);
  });
});
