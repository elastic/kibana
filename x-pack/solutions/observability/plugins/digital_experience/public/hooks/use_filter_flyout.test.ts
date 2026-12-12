/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useIsWithinMinBreakpoint } from '@elastic/eui';
import { useFilterFlyout } from './use_filter_flyout';

jest.mock('@elastic/eui', () => ({ useIsWithinMinBreakpoint: jest.fn() }));

describe('useFilterFlyout', () => {
  const wide = jest.mocked(useIsWithinMinBreakpoint);

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('opens in Push on wide screens without saving the default as a preference', () => {
    wide.mockReturnValue(true);
    const { result, rerender } = renderHook(useFilterFlyout);
    expect(result.current.isOpen).toBe(false);
    act(() => result.current.open());
    expect(result.current).toMatchObject({ type: 'push', isOpen: true, autoApply: true });
    act(() => result.current.close());
    wide.mockReturnValue(false);
    rerender();
    act(() => result.current.open());
    expect(result.current).toMatchObject({ type: 'overlay', isOpen: true, autoApply: false });
  });

  it('keeps an open draft in Overlay across a resize and respects an explicit mode on return', () => {
    wide.mockReturnValue(false);
    const { result, rerender, unmount } = renderHook(useFilterFlyout);
    act(() => result.current.open());
    wide.mockReturnValue(true);
    rerender();
    expect(result.current).toMatchObject({ type: 'overlay', isOpen: true, autoApply: false });
    act(() => result.current.changeType('push'));
    act(() => result.current.changeType('overlay'));
    unmount();
    const next = renderHook(useFilterFlyout);
    expect(next.result.current).toMatchObject({ type: 'overlay', isOpen: false });
  });
});
