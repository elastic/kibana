/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import {
  createServiceMapHoverStore,
  ServiceMapHoverProvider,
  useClearHoverOfGoneNode,
  useIsServiceMapCallHovered,
  useServiceMapHoverStore,
} from './service_map_hover_context';

describe('createServiceMapHoverStore', () => {
  it('starts with no hovered node', () => {
    expect(createServiceMapHoverStore().getHoveredNodeId()).toBeNull();
  });

  it('notifies the listeners when the hovered node changes', () => {
    const store = createServiceMapHoverStore();
    const listener = jest.fn();
    store.subscribe(listener);

    store.setHoveredNodeId('a');

    expect(store.getHoveredNodeId()).toBe('a');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the hovered node stays the same', () => {
    const store = createServiceMapHoverStore();
    store.setHoveredNodeId('a');
    const listener = jest.fn();
    store.subscribe(listener);

    store.setHoveredNodeId('a');

    expect(listener).not.toHaveBeenCalled();
  });

  it('stops notifying a listener once it unsubscribes', () => {
    const store = createServiceMapHoverStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);

    unsubscribe();
    store.setHoveredNodeId('a');

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('useIsServiceMapCallHovered', () => {
  const renderWithStore = (source: string, target: string) => {
    const store = createServiceMapHoverStore();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ServiceMapHoverProvider store={store}>{children}</ServiceMapHoverProvider>
    );
    const rendered = renderHook(() => useIsServiceMapCallHovered(source, target), { wrapper });
    return { store, ...rendered };
  };

  it('is false while no node is hovered', () => {
    expect(renderWithStore('a', 'b').result.current).toBe(false);
  });

  it('follows the pointer entering and leaving the source or the target', () => {
    const { store, result } = renderWithStore('a', 'b');

    act(() => store.setHoveredNodeId('a'));
    expect(result.current).toBe(true);

    act(() => store.setHoveredNodeId('b'));
    expect(result.current).toBe(true);

    act(() => store.setHoveredNodeId(null));
    expect(result.current).toBe(false);
  });

  it('is false while another node is hovered', () => {
    const { store, result } = renderWithStore('a', 'b');

    act(() => store.setHoveredNodeId('c'));

    expect(result.current).toBe(false);
  });

  it('does not render again when the pointer moves between nodes of other calls', () => {
    const store = createServiceMapHoverStore();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ServiceMapHoverProvider store={store}>{children}</ServiceMapHoverProvider>
    );
    let renders = 0;
    renderHook(
      () => {
        renders++;
        return useIsServiceMapCallHovered('a', 'b');
      },
      { wrapper }
    );
    const rendersBefore = renders;

    act(() => store.setHoveredNodeId('c'));
    act(() => store.setHoveredNodeId('d'));

    expect(renders).toBe(rendersBefore);
  });

  it('does not subscribe, and is never hovered, for a call that is not tracked', () => {
    const store = createServiceMapHoverStore();
    const subscribe = jest.spyOn(store, 'subscribe');
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ServiceMapHoverProvider store={store}>{children}</ServiceMapHoverProvider>
    );
    const { result } = renderHook(() => useIsServiceMapCallHovered('a', 'b', false), { wrapper });

    act(() => store.setHoveredNodeId('a'));

    expect(subscribe).not.toHaveBeenCalled();
    expect(result.current).toBe(false);
  });

  it('subscribes for a call that is tracked', () => {
    const store = createServiceMapHoverStore();
    const subscribe = jest.spyOn(store, 'subscribe');
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ServiceMapHoverProvider store={store}>{children}</ServiceMapHoverProvider>
    );
    renderHook(() => useIsServiceMapCallHovered('a', 'b', true), { wrapper });

    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it('is never hovered, and does not throw, in a map without a provider', () => {
    const { result } = renderHook(() => useIsServiceMapCallHovered('a', 'b'));

    expect(result.current).toBe(false);
  });

  it('does not share the hovered node between two providers', () => {
    const first = renderWithStore('a', 'b');
    const second = renderWithStore('a', 'b');

    act(() => first.store.setHoveredNodeId('a'));

    expect(first.result.current).toBe(true);
    expect(second.result.current).toBe(false);
  });
});

describe('useClearHoverOfGoneNode', () => {
  interface Node {
    id: string;
    hidden?: boolean;
  }

  const renderWithNodes = (initialNodes: Node[]) => {
    const store = createServiceMapHoverStore();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ServiceMapHoverProvider store={store}>{children}</ServiceMapHoverProvider>
    );
    const rendered = renderHook(({ nodes }) => useClearHoverOfGoneNode(nodes), {
      wrapper,
      initialProps: { nodes: initialNodes },
    });
    return { store, ...rendered };
  };

  it('keeps the hover while the hovered node is still shown', () => {
    const { store, rerender } = renderWithNodes([{ id: 'a' }, { id: 'b' }]);
    store.setHoveredNodeId('a');

    rerender({ nodes: [{ id: 'a' }, { id: 'c' }] });

    expect(store.getHoveredNodeId()).toBe('a');
  });

  it('clears the hover when the hovered node is gone, for example when its group closes', () => {
    const { store, rerender } = renderWithNodes([{ id: 'a' }, { id: 'b' }]);
    store.setHoveredNodeId('a');

    rerender({ nodes: [{ id: 'b' }] });

    expect(store.getHoveredNodeId()).toBeNull();
  });

  it('clears the hover when the hovered node is hidden', () => {
    const { store, rerender } = renderWithNodes([{ id: 'a' }]);
    store.setHoveredNodeId('a');

    rerender({ nodes: [{ id: 'a', hidden: true }] });

    expect(store.getHoveredNodeId()).toBeNull();
  });

  it('does nothing when no node is hovered', () => {
    const { store, rerender } = renderWithNodes([{ id: 'a' }]);
    const listener = jest.fn();
    store.subscribe(listener);

    rerender({ nodes: [] });

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('useServiceMapHoverStore', () => {
  it('returns the store of the provider', () => {
    const store = createServiceMapHoverStore();
    const { result } = renderHook(() => useServiceMapHoverStore(), {
      wrapper: ({ children }) => (
        <ServiceMapHoverProvider store={store}>{children}</ServiceMapHoverProvider>
      ),
    });

    expect(result.current).toBe(store);
  });

  it('throws when it is used without a provider', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => renderHook(() => useServiceMapHoverStore())).toThrow(
      'useServiceMapHoverStore must be used within a ServiceMapHoverProvider'
    );

    consoleError.mockRestore();
  });

  it('gives each provider its own store when none is passed', () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ServiceMapHoverProvider>{children}</ServiceMapHoverProvider>
    );
    const first = renderHook(() => useServiceMapHoverStore(), { wrapper });
    const second = renderHook(() => useServiceMapHoverStore(), { wrapper });

    expect(first.result.current).not.toBe(second.result.current);
  });

  it('keeps the same store when it renders again', () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ServiceMapHoverProvider>{children}</ServiceMapHoverProvider>
    );
    const { result, rerender } = renderHook(() => useServiceMapHoverStore(), { wrapper });
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });

  it('keeps the store it started with when the store prop changes', () => {
    const first = createServiceMapHoverStore();
    const second = createServiceMapHoverStore();
    let storeProp = first;
    const { result, rerender } = renderHook(() => useServiceMapHoverStore(), {
      wrapper: ({ children }) => (
        <ServiceMapHoverProvider store={storeProp}>{children}</ServiceMapHoverProvider>
      ),
    });

    storeProp = second;
    rerender();

    expect(result.current).toBe(first);
  });
});
