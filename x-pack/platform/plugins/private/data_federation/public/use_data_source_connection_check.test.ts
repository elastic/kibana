/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';

import { useDataSourceConnectionCheck } from './use_data_source_connection_check';
import { runMockDataSourceConnectionCheck } from './data_source_connection_status';

jest.mock('./data_source_connection_status', () => ({
  ...jest.requireActual('./data_source_connection_status'),
  runMockDataSourceConnectionCheck: jest.fn(),
}));

const runCheckMock = runMockDataSourceConnectionCheck as jest.MockedFunction<
  typeof runMockDataSourceConnectionCheck
>;

describe('useDataSourceConnectionCheck', () => {
  let dateNowSpy: jest.SpyInstance<number, []>;

  beforeEach(() => {
    runCheckMock.mockReset();
    dateNowSpy = jest.spyOn(Date, 'now');
  });

  afterEach(() => {
    dateNowSpy.mockRestore();
  });

  it('has no status or check time before a check has run', () => {
    const { result } = renderHook(() => useDataSourceConnectionCheck());

    expect(result.current.connectionStatuses.size).toBe(0);
    expect(result.current.connectionCheckedAt.size).toBe(0);
  });

  it('stores the time a check completed along with its status', async () => {
    runCheckMock.mockResolvedValue('broken');
    dateNowSpy.mockReturnValue(1_700_000_000_000);
    const { result } = renderHook(() => useDataSourceConnectionCheck());

    await act(async () => {
      await result.current.startConnectionCheck('alpha');
    });

    expect(result.current.connectionStatuses.get('alpha')).toBe('broken');
    expect(result.current.connectionCheckedAt.get('alpha')).toBe(1_700_000_000_000);
    expect(result.current.checkingDataSourceNames.has('alpha')).toBe(false);
  });

  it('updates the check time when a data source is checked again', async () => {
    runCheckMock.mockResolvedValue('connected');
    const { result } = renderHook(() => useDataSourceConnectionCheck());

    dateNowSpy.mockReturnValue(1_000);
    await act(async () => {
      await result.current.startConnectionCheck('alpha');
    });
    dateNowSpy.mockReturnValue(2_000);
    await act(async () => {
      await result.current.startConnectionCheck('alpha');
    });

    expect(result.current.connectionCheckedAt.get('alpha')).toBe(2_000);
  });

  it('does not store a check time while a check is still running', async () => {
    let resolveCheck: (status: 'connected') => void = () => {};
    runCheckMock.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve;
      })
    );
    const { result } = renderHook(() => useDataSourceConnectionCheck());

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.startConnectionCheck('alpha');
    });

    expect(result.current.checkingDataSourceNames.has('alpha')).toBe(true);
    expect(result.current.connectionCheckedAt.has('alpha')).toBe(false);

    await act(async () => {
      resolveCheck('connected');
      await pending;
    });

    expect(result.current.connectionCheckedAt.has('alpha')).toBe(true);
  });
});
