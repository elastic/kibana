/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { AWAITING_ACTIVITY_PERIOD_MS } from './awaiting_activity';
import { COMPONENT_WITH_ACTIVITY_KIND } from './component_with_activity_kind';
import { useIsAwaitingActivity } from './use_is_awaiting_activity';

const mockUseCanvasAwaitingActivitySince = jest.fn();
const mockEndAwaitingActivity = jest.fn();

jest.mock('../state_management', () => ({
  useCanvasAwaitingActivitySince: (kind: string, id: string) =>
    mockUseCanvasAwaitingActivitySince(kind, id),
  useCanvasEndAwaitingActivity: () => mockEndAwaitingActivity,
}));

const NOW = 1_000_000;
const { source, destination } = COMPONENT_WITH_ACTIVITY_KIND;

const renderAwaiting = (hasActivity = false) =>
  renderHook(({ active }: { active: boolean }) => useIsAwaitingActivity(source, 'a', active), {
    initialProps: { active: hasActivity },
  });

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  mockUseCanvasAwaitingActivitySince.mockReset();
  mockEndAwaitingActivity.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useIsAwaitingActivity', () => {
  it('asks the canvas state for the kind and the id', () => {
    mockUseCanvasAwaitingActivitySince.mockReturnValue(undefined);

    renderHook(() => useIsAwaitingActivity(destination, 'es-prod', false));

    expect(mockUseCanvasAwaitingActivitySince).toHaveBeenCalledWith(destination, 'es-prod');
  });

  it.each<[string, number | undefined, boolean]>([
    ['a component that no save started waiting', undefined, false],
    ['a wait that started just now', NOW, true],
    ['a wait whose period has ended', NOW - AWAITING_ACTIVITY_PERIOD_MS, false],
  ])('is as expected for %s', (_description, since, expected) => {
    mockUseCanvasAwaitingActivitySince.mockReturnValue(since);

    expect(renderAwaiting().result.current).toBe(expected);
  });

  it('turns false by itself when the period ends, and not before', () => {
    mockUseCanvasAwaitingActivitySince.mockReturnValue(NOW);
    const { result } = renderAwaiting();

    act(() => {
      jest.advanceTimersByTime(AWAITING_ACTIVITY_PERIOD_MS - 1);
    });
    expect(result.current).toBe(true);

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current).toBe(false);
  });

  it('turns true again when a later save starts the wait again', () => {
    mockUseCanvasAwaitingActivitySince.mockReturnValue(NOW);
    const { result, rerender } = renderAwaiting();
    act(() => {
      jest.advanceTimersByTime(AWAITING_ACTIVITY_PERIOD_MS);
    });
    expect(result.current).toBe(false);

    mockUseCanvasAwaitingActivitySince.mockReturnValue(Date.now());
    rerender({ active: false });

    expect(result.current).toBe(true);
  });

  describe('when the component shows activity', () => {
    it('is false right away, and ends the wait', () => {
      mockUseCanvasAwaitingActivitySince.mockReturnValue(NOW);

      const { result } = renderAwaiting(true);

      expect(result.current).toBe(false);
      expect(mockEndAwaitingActivity).toHaveBeenCalledTimes(1);
      expect(mockEndAwaitingActivity).toHaveBeenCalledWith(source, 'a');
    });

    it('ends the wait when the activity shows up later', () => {
      mockUseCanvasAwaitingActivitySince.mockReturnValue(NOW);
      const { result, rerender } = renderAwaiting(false);
      expect(result.current).toBe(true);
      expect(mockEndAwaitingActivity).not.toHaveBeenCalled();

      rerender({ active: true });

      expect(result.current).toBe(false);
      expect(mockEndAwaitingActivity).toHaveBeenCalledWith(source, 'a');
    });

    it('does not send anything for a component that is not waiting', () => {
      mockUseCanvasAwaitingActivitySince.mockReturnValue(undefined);

      renderAwaiting(true);

      expect(mockEndAwaitingActivity).not.toHaveBeenCalled();
    });
  });

  it('sets no timer for a component that is not waiting', () => {
    mockUseCanvasAwaitingActivitySince.mockReturnValue(undefined);

    renderAwaiting();

    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears its timer on unmount', () => {
    mockUseCanvasAwaitingActivitySince.mockReturnValue(NOW);
    const { unmount } = renderAwaiting();
    expect(jest.getTimerCount()).toBe(1);

    unmount();

    expect(jest.getTimerCount()).toBe(0);
  });
});
