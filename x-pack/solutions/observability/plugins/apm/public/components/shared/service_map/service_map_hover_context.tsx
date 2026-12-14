/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

export interface ServiceMapHoverStore {
  getHoveredNodeId: () => string | null;
  setHoveredNodeId: (nodeId: string | null) => void;
  subscribe: (listener: () => void) => () => void;
}

/**
 * The node the pointer is on. It is a store and not state, so that moving the pointer between
 * nodes renders only the calls that start or end at one of them, and not the whole map.
 */
export const createServiceMapHoverStore = (): ServiceMapHoverStore => {
  let hoveredNodeId: string | null = null;
  const listeners = new Set<() => void>();

  return {
    getHoveredNodeId: () => hoveredNodeId,
    setHoveredNodeId: (nodeId) => {
      if (nodeId === hoveredNodeId) {
        return;
      }
      hoveredNodeId = nodeId;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

const ServiceMapHoverContext = createContext<ServiceMapHoverStore | null>(null);

/** Gives the map its own store, so the panels of a dashboard do not share the node the pointer is on. */
export function ServiceMapHoverProvider({
  store,
  children,
}: {
  /** Only for tests. It is read once, on mount: the provider keeps the store it started with. */
  store?: ServiceMapHoverStore;
  children: React.ReactNode;
}) {
  const [hoverStore] = useState(() => store ?? createServiceMapHoverStore());

  return (
    <ServiceMapHoverContext.Provider value={hoverStore}>{children}</ServiceMapHoverContext.Provider>
  );
}

export const useServiceMapHoverStore = (): ServiceMapHoverStore => {
  const store = useContext(ServiceMapHoverContext);
  if (!store) {
    throw new Error('useServiceMapHoverStore must be used within a ServiceMapHoverProvider');
  }
  return store;
};

/**
 * A node that goes away under the pointer (its group closes, a filter hides it) never gets its
 * mouse leave, so the hover would stay on it. This clears it.
 */
export const useClearHoverOfGoneNode = (nodes: ReadonlyArray<{ id: string; hidden?: boolean }>) => {
  const { getHoveredNodeId, setHoveredNodeId } = useServiceMapHoverStore();

  useEffect(() => {
    const hoveredNodeId = getHoveredNodeId();
    if (hoveredNodeId === null) return;
    const hoveredNode = nodes.find(({ id }) => id === hoveredNodeId);
    if (!hoveredNode || hoveredNode.hidden) {
      setHoveredNodeId(null);
    }
  }, [nodes, getHoveredNodeId, setHoveredNodeId]);
};

const subscribeToNothing = () => () => {};

/**
 * Whether the pointer is on the source or the target of a call. A call that is not tracked (the
 * ones that never fade) does not subscribe, so the pointer moving costs it nothing. Neither does a
 * call in a map without a provider, like the contextual map, that does not track the pointer: it is
 * never hovered.
 */
export const useIsServiceMapCallHovered = (
  source: string,
  target: string,
  isTracked: boolean = true
): boolean => {
  const store = useContext(ServiceMapHoverContext);
  const isTracking = isTracked && store !== null;
  const getSnapshot = useCallback(() => {
    if (!isTracking || !store) return false;
    const hoveredNodeId = store.getHoveredNodeId();
    return hoveredNodeId !== null && (hoveredNodeId === source || hoveredNodeId === target);
  }, [isTracking, store, source, target]);

  return useSyncExternalStore(
    isTracking && store ? store.subscribe : subscribeToNothing,
    getSnapshot
  );
};
