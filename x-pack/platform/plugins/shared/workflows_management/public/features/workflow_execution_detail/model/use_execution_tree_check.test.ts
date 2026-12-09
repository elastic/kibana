/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { useExecutionTreeCheck } from './use_execution_tree_check';
import { useSerialPolling } from '../../../hooks/use_serial_polling';
import { createStartServicesMock } from '../../../mocks';
import { getTestProvider } from '../../../shared/mocks/test_providers';

jest.mock('../../../hooks/use_serial_polling');
const mockUseSerialPolling = useSerialPolling as jest.MockedFunction<typeof useSerialPolling>;

const CHECK_PATH = '/internal/workflows/executions/exec-1/tree/_check';

describe('useExecutionTreeCheck', () => {
  let services: ReturnType<typeof createStartServicesMock>;

  const renderCheck = (params: { isRunning: boolean; enabled: boolean }) =>
    renderHook(() => useExecutionTreeCheck({ executionId: 'exec-1', ...params }), {
      wrapper: getTestProvider({ services }),
    });

  const isPolling = () => mockUseSerialPolling.mock.calls.at(-1)?.[0].enabled;

  beforeEach(() => {
    jest.clearAllMocks();
    services = createStartServicesMock();
  });

  it('should not check when the execution tree is disabled', () => {
    const { result } = renderCheck({ isRunning: true, enabled: false });

    expect(result.current.hasRelatives).toBe(false);
    expect(services.http.get).not.toHaveBeenCalled();
    expect(isPolling()).toBe(false);
  });

  it('should return whether the execution has relatives', async () => {
    jest.mocked(services.http.get).mockResolvedValue({ hasRelatives: true });

    const { result } = renderCheck({ isRunning: false, enabled: true });

    await waitFor(() => expect(result.current.hasRelatives).toBe(true));
    expect(services.http.get).toHaveBeenCalledWith(CHECK_PATH, { version: '1' });
  });

  it('should keep checking while the execution is running and has no relatives yet', async () => {
    jest.mocked(services.http.get).mockResolvedValue({ hasRelatives: false });

    renderCheck({ isRunning: true, enabled: true });

    await waitFor(() => expect(isPolling()).toBe(true));
  });

  it('should stop checking once the execution has relatives', async () => {
    jest.mocked(services.http.get).mockResolvedValue({ hasRelatives: true });

    const { result } = renderCheck({ isRunning: true, enabled: true });

    await waitFor(() => expect(result.current.hasRelatives).toBe(true));
    expect(isPolling()).toBe(false);
  });

  it('should not check again when the execution is finished', async () => {
    jest.mocked(services.http.get).mockResolvedValue({ hasRelatives: false });

    renderCheck({ isRunning: false, enabled: true });

    await waitFor(() => expect(services.http.get).toHaveBeenCalledTimes(1));
    expect(isPolling()).toBe(false);
  });
});
