/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { HttpStart } from '@kbn/core/public';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import type { DefaultClientOptions } from '@kbn/server-route-repository-client';
import {
  CROSS_PROJECT_INDICES,
  LOCAL_INDICES,
  getRemoteClusterAliases,
  resolveIndices,
  type DigitalExperienceIndices,
} from '../../common/indices';
import type { DigitalExperienceServerRouteRepository } from '../../server';
import { useKibanaServices } from './use_kibana_services';

interface IndicesState {
  indices: DigitalExperienceIndices;
  /** True until the settings arrive the first time, and while they are read again. */
  isLoading: boolean;
  /** Whether cross-project search is on, which the settings then choose nothing of. */
  isCrossProjectSearch: boolean;
}

/** The indices of one `http` client: read once, shared by every component, until invalidated. */
interface IndicesStore {
  state: IndicesState;
  listeners: Set<() => void>;
  /** The read in flight; a newer read supersedes it. */
  readId: number;
  started: boolean;
}

const stores = new WeakMap<HttpStart, IndicesStore>();

const getStore = (http: HttpStart): IndicesStore => {
  let store = stores.get(http);
  if (!store) {
    store = {
      state: { indices: LOCAL_INDICES, isLoading: true, isCrossProjectSearch: false },
      listeners: new Set(),
      readId: 0,
      started: false,
    };
    stores.set(http, store);
  }
  return store;
};

const setState = (store: IndicesStore, state: IndicesState): void => {
  store.state = state;
  store.listeners.forEach((listener) => listener());
};

/**
 * Reads the settings and resolves the indices as the server does: every remote cluster for "all",
 * else the selected ones this cluster still has. A failed read leaves this cluster's indices, so the
 * views never wait on or fail with the settings.
 */
const readIndices = async (http: HttpStart, store: IndicesStore): Promise<void> => {
  store.started = true;
  store.readId += 1;
  const { readId } = store;
  // Keep the indices of the last read while the next one loads.
  setState(store, { ...store.state, isLoading: true });
  const client = createRepositoryClient<
    DigitalExperienceServerRouteRepository,
    DefaultClientOptions
  >({ http });
  let indices = LOCAL_INDICES;
  let isCrossProjectSearch = false;
  try {
    const response = await client.fetch('GET /internal/digital_experience/settings');
    isCrossProjectSearch = response.isCrossProjectSearch;
    // CPS searches the projects of the space without a `cluster:` prefix, so nothing is added.
    const aliases = isCrossProjectSearch
      ? []
      : getRemoteClusterAliases(response.settings, response.remoteClusters);
    if (isCrossProjectSearch) {
      indices = CROSS_PROJECT_INDICES;
    } else {
      indices = aliases.length === 0 ? LOCAL_INDICES : resolveIndices(aliases);
    }
  } catch {
    indices = LOCAL_INDICES;
  }
  if (readId === store.readId) {
    setState(store, { indices, isLoading: false, isCrossProjectSearch });
  }
};

/**
 * The index expressions the views read: this cluster's, and the remote clusters' the settings
 * select. They are this cluster's alone until the settings arrive, and when they can't be read, so
 * a query that must not run on the wrong data waits for `isLoading` to be false.
 */
export const useIndices = (): IndicesState => {
  const { http } = useKibanaServices();
  const store = getStore(http);

  useEffect(() => {
    if (!store.started) {
      void readIndices(http, store);
    }
  }, [http, store]);

  const subscribe = useCallback(
    (listener: () => void) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    [store]
  );
  return useSyncExternalStore(subscribe, () => store.state);
};

/** Reads the settings again, e.g. after they are saved, for every component using the indices. */
export const useInvalidateIndices = (): (() => Promise<void>) => {
  const { http } = useKibanaServices();
  return useCallback(() => readIndices(http, getStore(http)), [http]);
};
