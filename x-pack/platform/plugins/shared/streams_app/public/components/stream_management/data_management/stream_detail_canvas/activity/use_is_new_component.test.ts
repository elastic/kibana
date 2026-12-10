/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { COMPONENT_WITH_ACTIVITY_KIND } from './component_with_activity_kind';
import { NEW_COMPONENT_PERIOD_MS } from './new_components';
import { useIsNewComponent } from './use_is_new_component';

const mockUseCanvasNewComponentSavedAt = jest.fn();

jest.mock('../state_management', () => ({
  useCanvasNewComponentSavedAt: (kind: string, key: string) =>
    mockUseCanvasNewComponentSavedAt(kind, key),
}));

const NOW = 1_000_000;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  mockUseCanvasNewComponentSavedAt.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useIsNewComponent', () => {
  it('asks the canvas state for the kind and the key', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(undefined);

    renderHook(() => useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.destination, 'es-prod'));

    expect(mockUseCanvasNewComponentSavedAt).toHaveBeenCalledWith(
      COMPONENT_WITH_ACTIVITY_KIND.destination,
      'es-prod'
    );
  });

  it('is false for a component that no save added', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(undefined);

    const { result } = renderHook(() =>
      useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.source, 'a')
    );

    expect(result.current).toBe(false);
  });

  it('is true for a component that a save just added', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(NOW);

    const { result } = renderHook(() =>
      useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.source, 'a')
    );

    expect(result.current).toBe(true);
  });

  it('is false for a component whose period has ended', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(NOW - NEW_COMPONENT_PERIOD_MS);

    const { result } = renderHook(() =>
      useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.source, 'a')
    );

    expect(result.current).toBe(false);
  });

  it('turns false by itself when the period ends, and not before', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(NOW);
    const { result } = renderHook(() =>
      useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.source, 'a')
    );

    act(() => {
      jest.advanceTimersByTime(NEW_COMPONENT_PERIOD_MS - 1);
    });
    expect(result.current).toBe(true);

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current).toBe(false);
  });

  it('turns true again when a later save adds the component again', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(NOW);
    const { result, rerender } = renderHook(() =>
      useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.source, 'a')
    );
    act(() => {
      jest.advanceTimersByTime(NEW_COMPONENT_PERIOD_MS);
    });
    expect(result.current).toBe(false);

    mockUseCanvasNewComponentSavedAt.mockReturnValue(Date.now());
    rerender();

    expect(result.current).toBe(true);
  });

  it('sets no timer for a component that is not new', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(undefined);

    renderHook(() => useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.source, 'a'));

    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears its timer on unmount', () => {
    mockUseCanvasNewComponentSavedAt.mockReturnValue(NOW);
    const { unmount } = renderHook(() =>
      useIsNewComponent(COMPONENT_WITH_ACTIVITY_KIND.source, 'a')
    );
    expect(jest.getTimerCount()).toBe(1);

    unmount();

    expect(jest.getTimerCount()).toBe(0);
  });
});
