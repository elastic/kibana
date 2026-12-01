/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useHasSettled, type UseHasSettledParams } from './use_has_settled';

const renderUseHasSettled = (initialProps: UseHasSettledParams) =>
  renderHook((props: UseHasSettledParams) => useHasSettled(props), { initialProps });

describe('useHasSettled', () => {
  it('returns false while the first load is in flight, then true once it finishes', () => {
    const { result, rerender } = renderUseHasSettled({ key: 'rule-1', isLoading: true });

    expect(result.current).toBe(false);

    rerender({ key: 'rule-1', isLoading: false });

    expect(result.current).toBe(true);
  });

  it('waits for the refetch of cached data, which is loading on the first render', () => {
    // a cached value is available immediately but its mount refetch is still running
    const { result } = renderUseHasSettled({ key: 'rule-1', isLoading: true });

    expect(result.current).toBe(false);
  });

  it('stays true when the same key is refetched in the background', () => {
    const { result, rerender } = renderUseHasSettled({ key: 'rule-1', isLoading: true });
    rerender({ key: 'rule-1', isLoading: false });

    rerender({ key: 'rule-1', isLoading: true });
    expect(result.current).toBe(true);

    rerender({ key: 'rule-1', isLoading: false });
    expect(result.current).toBe(true);
  });

  it('starts over when the key changes and settles once the new key has loaded', () => {
    const { result, rerender } = renderUseHasSettled({ key: 'rule-1', isLoading: true });
    rerender({ key: 'rule-1', isLoading: false });
    expect(result.current).toBe(true);

    rerender({ key: 'rule-2', isLoading: true });
    expect(result.current).toBe(false);

    rerender({ key: 'rule-2', isLoading: false });
    expect(result.current).toBe(true);
  });

  it('settles for an undefined key once nothing is loading', () => {
    const { result } = renderUseHasSettled({ key: undefined, isLoading: false });

    expect(result.current).toBe(true);
  });
});
