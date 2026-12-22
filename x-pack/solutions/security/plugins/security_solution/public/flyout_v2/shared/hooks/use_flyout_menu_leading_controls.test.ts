/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { getFlyoutManagerStore } from '@elastic/eui';
import { useFlyoutSessionContext } from '../../session_context';
import { useFlyoutMenuLeadingControls } from './use_flyout_menu_leading_controls';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  getFlyoutManagerStore: jest.fn(),
}));
jest.mock('../../session_context', () => ({
  useFlyoutSessionContext: jest.fn(),
}));

describe('useFlyoutMenuLeadingControls', () => {
  let historyItems: unknown[];
  let listeners: Set<() => void>;

  const setHistoryItemCount = (count: number) => {
    historyItems = Array.from({ length: count }, (_, i) => ({ title: `item ${i}` }));
    listeners.forEach((listener) => listener());
  };

  beforeEach(() => {
    historyItems = [];
    listeners = new Set();
    jest.mocked(getFlyoutManagerStore).mockReturnValue({
      get historyItems() {
        return historyItems;
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as ReturnType<typeof getFlyoutManagerStore>);
    jest.mocked(useFlyoutSessionContext).mockReturnValue({
      isChildFlyout: false,
    } as ReturnType<typeof useFlyoutSessionContext>);
  });

  it('has no leading controls without history', () => {
    const { result } = renderHook(() => useFlyoutMenuLeadingControls());

    expect(result.current).toEqual({ hasBackButton: false, hasHistoryMenu: false });
  });

  it('has the Back button with a single history item', () => {
    setHistoryItemCount(1);

    const { result } = renderHook(() => useFlyoutMenuLeadingControls());

    expect(result.current).toEqual({ hasBackButton: true, hasHistoryMenu: false });
  });

  it('adds the history menu from two history items on', () => {
    setHistoryItemCount(2);

    const { result } = renderHook(() => useFlyoutMenuLeadingControls());

    expect(result.current).toEqual({ hasBackButton: true, hasHistoryMenu: true });
  });

  it('updates when the history changes', () => {
    const { result } = renderHook(() => useFlyoutMenuLeadingControls());
    expect(result.current.hasBackButton).toBe(false);

    act(() => setHistoryItemCount(1));

    expect(result.current.hasBackButton).toBe(true);
  });

  it('never has leading controls in a child flyout', () => {
    setHistoryItemCount(3);
    jest.mocked(useFlyoutSessionContext).mockReturnValue({
      isChildFlyout: true,
    } as ReturnType<typeof useFlyoutSessionContext>);

    const { result } = renderHook(() => useFlyoutMenuLeadingControls());

    expect(result.current).toEqual({ hasBackButton: false, hasHistoryMenu: false });
  });
});
