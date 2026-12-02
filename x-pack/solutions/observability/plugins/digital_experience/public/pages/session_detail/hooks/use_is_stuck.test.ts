/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useIsStuck } from './use_is_stuck';

type Callback = (entries: Array<Partial<IntersectionObserverEntry>>) => void;

describe('useIsStuck', () => {
  let report: Callback;
  let options: IntersectionObserverInit | undefined;
  const disconnect = jest.fn();
  const original = window.IntersectionObserver;

  beforeEach(() => {
    disconnect.mockClear();
    window.IntersectionObserver = jest.fn((callback: Callback, init?: IntersectionObserverInit) => {
      report = callback;
      options = init;
      return { observe: jest.fn(), disconnect };
    }) as unknown as typeof IntersectionObserver;
  });

  afterEach(() => {
    window.IntersectionObserver = original;
  });

  const renderStuck = () => {
    const sentinel = { current: document.createElement('div') };
    const sticky = { current: document.createElement('div') };
    sticky.current.style.top = '120px';
    document.body.append(sentinel.current, sticky.current);
    return renderHook(() => useIsStuck(sentinel, sticky, 0));
  };

  const rootBounds = { top: 120 } as DOMRectReadOnly;

  it('watches the line the element sticks at, below what covers the top of the page', () => {
    renderStuck();

    expect(options?.rootMargin).toBe('-120px 0px 0px 0px');
  });

  it('is stuck once the page scrolls the sentinel above that line, and not once it is back', () => {
    const { result } = renderStuck();
    expect(result.current).toBe(false);

    act(() =>
      report([
        { isIntersecting: false, rootBounds, boundingClientRect: { top: 40 } as DOMRectReadOnly },
      ])
    );
    expect(result.current).toBe(true);

    act(() =>
      report([
        { isIntersecting: true, rootBounds, boundingClientRect: { top: 300 } as DOMRectReadOnly },
      ])
    );
    expect(result.current).toBe(false);
  });

  it('is not stuck when the sentinel is below the bottom of the view', () => {
    const { result } = renderStuck();

    act(() =>
      report([
        { isIntersecting: false, rootBounds, boundingClientRect: { top: 2000 } as DOMRectReadOnly },
      ])
    );

    expect(result.current).toBe(false);
  });

  it('stops watching when it goes', () => {
    const { unmount } = renderStuck();

    unmount();

    expect(disconnect).toHaveBeenCalled();
  });
});
