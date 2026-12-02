/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { useAgentConnection } from './use_agent_connection';

jest.mock('./use_session_memory_exists');
jest.mock('./use_can_write_context_engine');

const { useSessionMemoryExists } = jest.requireMock('./use_session_memory_exists');
const { useCanWriteContextEngine } = jest.requireMock('./use_can_write_context_engine');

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

const existsResult = (overrides: Record<string, unknown> = {}) => ({
  exists: false,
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
      ...props,
    },
  });

describe('useAgentConnection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSessionMemoryExists.mockReturnValue(existsResult());
    useCanWriteContextEngine.mockReturnValue(true);
  });

  it('is off for a user who cannot write, because their agent could never save a memory', () => {
    useCanWriteContextEngine.mockReturnValue(false);
    const { result } = renderAgentConnection();

    expect(result.current.status).toBe('off');
    expect(useSessionMemoryExists).toHaveBeenCalledWith('my-ai-index', {
      enabled: false,
      retry: 1,
    });
  });

  it('is off with memory off, without checking for a memory', () => {
    const { result } = renderAgentConnection({ isMemoryEnabled: false });

    expect(result.current.status).toBe('off');
    expect(useSessionMemoryExists).toHaveBeenCalledWith('my-ai-index', {
      enabled: false,
      retry: 1,
    });
  });

  it('checks with the URL id before the AI index is loaded', () => {
    const { result } = renderAgentConnection({ aiIndex: undefined });

    expect(useSessionMemoryExists).toHaveBeenCalledWith('my-ai-index', { enabled: true, retry: 1 });
    expect(result.current.status).toBe('loading');
  });

  it('is off for a managed AI index', () => {
    const { result } = renderAgentConnection({ aiIndex: { ...aiIndex, managed: true } });

    expect(result.current.status).toBe('off');
  });

  it('is loading while the check loads, and unknown after it failed', () => {
    useSessionMemoryExists.mockReturnValue(existsResult({ isLoading: true }));
    expect(renderAgentConnection().result.current.status).toBe('loading');
    expect(renderAgentConnection({ aiIndex: undefined }).result.current.status).toBe('loading');

    useSessionMemoryExists.mockReturnValue(existsResult({ isError: true }));
    expect(renderAgentConnection().result.current.status).toBe('unknown');
  });

  it('is not connected without a memory, and connected with one', () => {
    expect(renderAgentConnection().result.current.status).toBe('not_connected');

    useSessionMemoryExists.mockReturnValue(existsResult({ exists: true }));
    expect(renderAgentConnection().result.current).toEqual({
      status: 'connected',
      isNewlyConnected: false,
      refetch: mockRefetch,
    });
  });

  it('stays not connected when a later check fails', () => {
    const { result, rerender } = renderAgentConnection();
    expect(result.current.status).toBe('not_connected');

    useSessionMemoryExists.mockReturnValue(existsResult({ isError: true }));
    rerender({ aiIndexId: 'my-ai-index', aiIndex, isMemoryEnabled: true });

    expect(result.current.status).toBe('not_connected');
  });

  it('stays connected when a later check fails', () => {
    useSessionMemoryExists.mockReturnValue(existsResult({ exists: true, isError: true }));

    expect(renderAgentConnection().result.current.status).toBe('connected');
  });

  it('is newly connected when the first memory arrives while open', () => {
    const { result, rerender } = renderAgentConnection();
    expect(result.current.isNewlyConnected).toBe(false);

    useSessionMemoryExists.mockReturnValue(existsResult({ exists: true }));
    rerender({ aiIndexId: 'my-ai-index', aiIndex, isMemoryEnabled: true });

    expect(result.current).toMatchObject({ status: 'connected', isNewlyConnected: true });
  });

  it('is not newly connected for another AI index', () => {
    const { result, rerender } = renderAgentConnection();

    useSessionMemoryExists.mockReturnValue(existsResult({ exists: true }));
    rerender({
      aiIndexId: 'other-ai-index',
      aiIndex: { ...aiIndex, id: 'other-ai-index' },
      isMemoryEnabled: true,
    });

    expect(result.current.isNewlyConnected).toBe(false);
  });
});
