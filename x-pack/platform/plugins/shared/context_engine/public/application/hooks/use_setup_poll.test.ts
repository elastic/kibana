/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { SETUP_POLL_INTERVAL_MS, useSetupPoll } from './use_setup_poll';

const mockRefetchMemoryCount = jest.fn();
const mockRefetchDocumentCount = jest.fn();

type HookProps = Parameters<typeof useSetupPoll>[0];

const defaultProps: HookProps = {
  isActive: true,
  isWaitingForAgent: false,
  refetchAgentConnection: mockRefetchMemoryCount,
  isWaitingForDocuments: false,
  refetchDocumentCount: mockRefetchDocumentCount,
};

const renderSetupPoll = (props: Partial<HookProps> = {}) =>
  renderHook((hookProps: HookProps) => useSetupPoll(hookProps), {
    initialProps: { ...defaultProps, ...props },
  });

const waitTicks = (ticks: number) => {
  act(() => {
    jest.advanceTimersByTime(SETUP_POLL_INTERVAL_MS * ticks);
  });
};

describe('useSetupPoll', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('checks only for a memory while waiting only for an agent', () => {
    renderSetupPoll({ isWaitingForAgent: true });

    waitTicks(2);

    expect(mockRefetchMemoryCount).toHaveBeenCalledTimes(2);
    expect(mockRefetchDocumentCount).not.toHaveBeenCalled();
  });

  it('loads only the document count while waiting only for documents (memory off)', () => {
    renderSetupPoll({ isWaitingForDocuments: true });

    waitTicks(2);

    expect(mockRefetchDocumentCount).toHaveBeenCalledTimes(2);
    expect(mockRefetchMemoryCount).not.toHaveBeenCalled();
  });

  it('loads both counts with one timer while waiting for both', () => {
    renderSetupPoll({ isWaitingForAgent: true, isWaitingForDocuments: true });

    waitTicks(1);

    expect(mockRefetchMemoryCount).toHaveBeenCalledTimes(1);
    expect(mockRefetchDocumentCount).toHaveBeenCalledTimes(1);
  });

  it('keeps checking for a memory after the first documents arrive', () => {
    const { rerender } = renderSetupPoll({ isWaitingForAgent: true, isWaitingForDocuments: true });
    waitTicks(1);

    rerender({ ...defaultProps, isWaitingForAgent: true, isWaitingForDocuments: false });
    waitTicks(1);

    expect(mockRefetchMemoryCount).toHaveBeenCalledTimes(2);
    expect(mockRefetchDocumentCount).toHaveBeenCalledTimes(1);
  });

  it('stops when nothing is missing any more', () => {
    const { rerender } = renderSetupPoll({ isWaitingForDocuments: true });
    waitTicks(1);

    rerender(defaultProps);
    waitTicks(2);

    expect(mockRefetchDocumentCount).toHaveBeenCalledTimes(1);
  });

  it('does not poll while not active', () => {
    renderSetupPoll({ isActive: false, isWaitingForAgent: true, isWaitingForDocuments: true });

    waitTicks(2);

    expect(mockRefetchMemoryCount).not.toHaveBeenCalled();
    expect(mockRefetchDocumentCount).not.toHaveBeenCalled();
  });

  it('skips the checks while the browser tab is hidden', () => {
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    renderSetupPoll({ isWaitingForAgent: true, isWaitingForDocuments: true });

    waitTicks(2);
    expect(mockRefetchMemoryCount).not.toHaveBeenCalled();
    expect(mockRefetchDocumentCount).not.toHaveBeenCalled();

    visibility.mockReturnValue('visible');
    waitTicks(1);
    expect(mockRefetchMemoryCount).toHaveBeenCalledTimes(1);
    expect(mockRefetchDocumentCount).toHaveBeenCalledTimes(1);

    visibility.mockRestore();
  });
});
