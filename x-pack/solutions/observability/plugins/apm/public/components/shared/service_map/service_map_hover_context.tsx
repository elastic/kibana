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

const ServiceMapHoverContext = createContext<ServiceMapHoverStore>(createServiceMapHoverStore());

export function ServiceMapHoverProvider({
  store,
  children,
}: {
  store: ServiceMapHoverStore;
  children: React.ReactNode;
}) {
  return (
    <ServiceMapHoverContext.Provider value={store}>{children}</ServiceMapHoverContext.Provider>
  );
}

export const useServiceMapHoverStore = (): ServiceMapHoverStore =>
  useContext(ServiceMapHoverContext);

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
 * ones that never fade) does not subscribe, so the pointer moving costs it nothing.
 */
export const useIsServiceMapCallHovered = (
  source: string,
  target: string,
  isTracked: boolean = true
): boolean => {
  const { getHoveredNodeId, subscribe } = useContext(ServiceMapHoverContext);
  const getSnapshot = useCallback(() => {
    if (!isTracked) return false;
    const hoveredNodeId = getHoveredNodeId();
    return hoveredNodeId !== null && (hoveredNodeId === source || hoveredNodeId === target);
  }, [getHoveredNodeId, isTracked, source, target]);

  return useSyncExternalStore(isTracked ? subscribe : subscribeToNothing, getSnapshot);
};
