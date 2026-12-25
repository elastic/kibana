/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext, useState, useSyncExternalStore } from 'react';
import type { MutableRefObject } from 'react';

export interface ResultsAccordionStore {
  get: () => boolean;
  set: (isOpen: boolean) => void;
  subscribe: (listener: () => void) => () => void;
}

/** Lives outside React state so changing it does not re-render the component that provides it. */
export const createResultsAccordionStore = (): ResultsAccordionStore => {
  let isOpen = false;
  const listeners = new Set<() => void>();
  return {
    get: () => isOpen,
    set: (nextIsOpen) => {
      if (nextIsOpen === isOpen) return;
      isOpen = nextIsOpen;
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

export interface ESQLEditorContextValue {
  editorHeightRef: MutableRefObject<number | undefined>;
  resultsAccordion: ResultsAccordionStore;
}

export const ESQLEditorContext = createContext<ESQLEditorContextValue | undefined>(undefined);

export const useESQLEditorContext = () => useContext(ESQLEditorContext);

/** Kept in the context, when there is one, so it survives the editor remounting on query submit. */
export const useResultsAccordionState = () => {
  const [localStore] = useState(createResultsAccordionStore);
  const store = useESQLEditorContext()?.resultsAccordion ?? localStore;
  const isOpen = useSyncExternalStore(store.subscribe, store.get);
  return [isOpen, store.set] as const;
};
