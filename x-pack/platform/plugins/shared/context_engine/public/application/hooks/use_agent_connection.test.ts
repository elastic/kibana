/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { AGENT_CONNECTION_POLL_INTERVAL_MS, useAgentConnection } from './use_agent_connection';

jest.mock('./use_memory_count');
jest.mock('@kbn/react-query', () => ({
  useQueryClient: () => mockQueryClient,
}));

const { useMemoryCount } = jest.requireMock('./use_memory_count');

const mockQueryClient = { invalidateQueries: jest.fn() };
const mockRefetch = jest.fn();

const aiIndex: GetAiIndexResponse = {
  id: 'my-ai-index',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-01-01T00:00:00.000Z',
  date_modified: '2026-01-01T00:00:00.000Z',
};

const memoryCountResult = (overrides: Record<string, unknown> = {}) => ({
  memoryCount: 0,
  isLoading: false,
  isError: false,
  refetch: mockRefetch,
  ...overrides,
});

type HookProps = Parameters<typeof useAgentConnection>[0];

const renderAgentConnection = (props: Partial<HookProps> = {}) =>
  renderHook((hookProps: HookProps) => useAgentConnection(hookProps), {
    initialProps: {
      aiIndexId: 'my-ai-index',
      aiIndex,
      isMemoryEnabled: true,
      poll: false,
      ...props,
    },
  });

describe('useAgentConnection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    useMemoryCount.mockReturnValue(memoryCountResult());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('is off with memory off, without loading the memory count', () => {
    const { result } = renderAgentConnection({ isMemoryEnabled: false });

    expect(result.current.status).toBe('off');
    expect(useMemoryCount).toHaveBeenCalledWith('my-ai-index', { enabled: false, retry: 1 });
  });

  it('loads the count from the URL id before the AI index is loaded', () => {
    const { result } = renderAgentConnection({ aiIndex: undefined });

    expect(useMemoryCount).toHaveBeenCalledWith('my-ai-index', { enabled: true, retry: 1 });
    expect(result.current.status).toBe('loading');
  });

  it('is off for a managed AI index', () => {
    const { result } = renderAgentConnection({ aiIndex: { ...aiIndex, managed: true } });

    expect(result.current.status).toBe('off');
  });

  it('is loading while the count loads, and unknown after it failed', () => {
    useMemoryCount.mockReturnValue(memoryCountResult({ isLoading: true }));
    expect(renderAgentConnection().result.current.status).toBe('loading');
    expect(renderAgentConnection({ aiIndex: undefined }).result.current.status).toBe('loading');

    useMemoryCount.mockReturnValue(memoryCountResult({ isError: true }));
    expect(renderAgentConnection().result.current.status).toBe('unknown');
  });

  it('is not connected without memories, and connected with one', () => {
    expect(renderAgentConnection().result.current.status).toBe('not_connected');

    useMemoryCount.mockReturnValue(memoryCountResult({ memoryCount: 1 }));
    expect(renderAgentConnection().result.current).toEqual({
      status: 'connected',
      isNewlyConnected: false,
    });
  });

  it('stays not connected when a later check fails', () => {
    const { result, rerender } = renderAgentConnection({ poll: true });
    expect(result.current.status).toBe('not_connected');

    useMemoryCount.mockReturnValue(memoryCountResult({ isError: true }));
    rerender({ aiIndexId: 'my-ai-index', aiIndex, isMemoryEnabled: true, poll: true });

    expect(result.current.status).toBe('not_connected');
  });

  it('stays connected when a later check fails', () => {
    useMemoryCount.mockReturnValue(memoryCountResult({ memoryCount: 1, isError: true }));

    expect(renderAgentConnection().result.current.status).toBe('connected');
  });

  it('checks again every few seconds while polling and not connected', () => {
    renderAgentConnection({ poll: true });

    act(() => {
      jest.advanceTimersByTime(AGENT_CONNECTION_POLL_INTERVAL_MS * 2);
    });

    expect(mockRefetch).toHaveBeenCalledTimes(2);
  });

  it('keeps checking after a failed check', () => {
    useMemoryCount.mockReturnValue(memoryCountResult({ isError: true }));
    renderAgentConnection({ poll: true });

    act(() => {
      jest.advanceTimersByTime(AGENT_CONNECTION_POLL_INTERVAL_MS);
    });

    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('does not check again without polling, or once connected', () => {
    renderAgentConnection({ poll: false });
    useMemoryCount.mockReturnValue(memoryCountResult({ memoryCount: 1 }));
    renderAgentConnection({ poll: true });

    act(() => {
      jest.advanceTimersByTime(AGENT_CONNECTION_POLL_INTERVAL_MS * 2);
    });

    expect(mockRefetch).not.toHaveBeenCalled();
  });

  it('is newly connected when the first memory arrives while open, and reloads the lists', () => {
    const { result, rerender } = renderAgentConnection({ poll: true });
    expect(result.current.isNewlyConnected).toBe(false);

    useMemoryCount.mockReturnValue(memoryCountResult({ memoryCount: 1 }));
    rerender({ aiIndexId: 'my-ai-index', aiIndex, isMemoryEnabled: true, poll: true });

    expect(result.current).toEqual({ status: 'connected', isNewlyConnected: true });
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['context_engine', 'ai_index', 'my-ai-index', 'list_ki'],
    });
  });

  it('is not newly connected for another AI index', () => {
    const { result, rerender } = renderAgentConnection();

    useMemoryCount.mockReturnValue(memoryCountResult({ memoryCount: 1 }));
    rerender({
      aiIndexId: 'other-ai-index',
      aiIndex: { ...aiIndex, id: 'other-ai-index' },
      isMemoryEnabled: true,
      poll: false,
    });

    expect(result.current.isNewlyConnected).toBe(false);
  });
});
