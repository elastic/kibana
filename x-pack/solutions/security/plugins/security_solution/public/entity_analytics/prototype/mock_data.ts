/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * EA vision design prototype — loads its mock data from the browser, so a deployment of the branch
 * fills itself in: the pages load the data on a first visit, and the server refreshes it from then
 * on. The Kibana half of the setup (entity store, watchlists, alerts index) runs here, in the
 * session of the visitor; the server indexes the corpus (see `EA_VISION_LOAD_URL`).
 */

import { useEffect, useSyncExternalStore } from 'react';
import { i18n } from '@kbn/i18n';
import { KibanaServices } from '../../common/lib/kibana';
import { API_VERSIONS } from '../../../common/entity_analytics/constants';
import { WATCHLISTS_URL } from '../../../common/entity_analytics/watchlists/constants';
import { FACELIFT_WATCHLISTS } from '../../../common/entity_analytics/ea_vision/corpus';
import {
  EA_VISION_ENTITY_TYPES,
  EA_VISION_LOAD_URL,
  EA_VISION_STATUS_URL,
  EA_VISION_WATCHLIST_DESCRIPTIONS,
  getEaVisionWatchlistRiskModifier,
  type EaVisionStatus,
} from '../../../common/entity_analytics/ea_vision/constants';

const PUBLIC_VERSION = API_VERSIONS.public.v1;
const ENTITY_STORE_INTERNAL_VERSION = '2';
const ENTITY_STORE_API = '/api/security/entity_store';
const ENTITY_STORE_INTERNAL_API = '/internal/security/entity_store';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Installs the store for users, hosts and services and waits until it runs. */
const ensureEntityStore = async () => {
  const { http } = KibanaServices.get();
  const getStatus = () =>
    http.get<{ status: string }>(`${ENTITY_STORE_API}/status`, { version: PUBLIC_VERSION });
  let { status } = await getStatus();
  if (status === 'not_installed') {
    await http.post(`${ENTITY_STORE_API}/install`, {
      version: PUBLIC_VERSION,
      body: JSON.stringify({ entityTypes: EA_VISION_ENTITY_TYPES }),
    });
  } else if (status === 'stopped') {
    await http.put(`${ENTITY_STORE_API}/start`, { version: PUBLIC_VERSION });
  }
  for (let attempt = 0; status !== 'running'; attempt++) {
    if (status === 'error' || attempt > 60) {
      throw new Error(`The Entity Store did not start (status: ${status})`);
    }
    await sleep(2000);
    ({ status } = await getStatus());
  }
};

/**
 * Stops the store's maintainers (risk scoring, watchlist sync, relationships): they would
 * recompute risk and watchlist membership from source data and overwrite the corpus.
 */
const stopMaintainers = async () => {
  const { http } = KibanaServices.get();
  const { maintainers } = await http.get<{
    maintainers: Array<{ id: string; taskStatus: string }>;
  }>(`${ENTITY_STORE_INTERNAL_API}/entity_maintainers`, {
    version: ENTITY_STORE_INTERNAL_VERSION,
  });
  for (const { id, taskStatus } of maintainers) {
    if (taskStatus !== 'stopped') {
      await http.put(`${ENTITY_STORE_INTERNAL_API}/entity_maintainers/stop/${id}`, {
        version: ENTITY_STORE_INTERNAL_VERSION,
      });
    }
  }
};

/** Creates the corpus watchlists that don't exist yet; returns their ids by name. */
const ensureWatchlists = async (): Promise<Record<string, string>> => {
  const { http } = KibanaServices.get();
  const existing = await http.get<Array<{ id?: string; name: string }>>(`${WATCHLISTS_URL}/list`, {
    version: PUBLIC_VERSION,
  });
  const ids: Record<string, string> = {};
  for (const name of FACELIFT_WATCHLISTS) {
    const found = existing.find((watchlist) => watchlist.name === name);
    if (found?.id) {
      ids[name] = found.id;
    } else {
      const created = await http.post<{ id: string }>(WATCHLISTS_URL, {
        version: PUBLIC_VERSION,
        body: JSON.stringify({
          name,
          description: EA_VISION_WATCHLIST_DESCRIPTIONS[name],
          riskModifier: getEaVisionWatchlistRiskModifier(name),
        }),
      });
      ids[name] = created.id;
    }
  }
  return ids;
};

const getStatus = () =>
  KibanaServices.get().http.get<EaVisionStatus>(EA_VISION_STATUS_URL, {
    version: API_VERSIONS.internal.v1,
  });

const load = async () => {
  const { http } = KibanaServices.get();
  await ensureEntityStore();
  await stopMaintainers();
  const watchlistIds = await ensureWatchlists();
  // Security creates the alerts index of a space on its first alert; there are no rules here.
  if (!(await getStatus()).hasAlertsIndex) {
    await http.post('/api/detection_engine/index', { version: PUBLIC_VERSION });
  }
  await http.post(EA_VISION_LOAD_URL, {
    version: API_VERSIONS.internal.v1,
    body: JSON.stringify({ watchlistIds }),
  });
  // Once more: a maintainer that was running its first round right after the install stays on.
  await stopMaintainers();
};

/** `unknown` until the server tells whether the data is there; `ready` also after a failure. */
type MockDataState = 'unknown' | 'loading' | 'ready';

let state: MockDataState = 'unknown';
const listeners = new Set<() => void>();
const setState = (next: MockDataState) => {
  state = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const showError = (err: unknown) =>
  KibanaServices.get().notifications.toasts.addWarning({
    title: i18n.translate('xpack.securitySolution.entityAnalytics.prototypeMockData.failed', {
      defaultMessage: "Couldn't load the prototype data",
    }),
    text: i18n.translate('xpack.securitySolution.entityAnalytics.prototypeMockData.failedText', {
      defaultMessage:
        'Setting it up takes a user who can manage the Entity Store, like a superuser. {error}',
      values: { error: err instanceof Error ? err.message : String(err) },
    }),
  });

/**
 * A first visit loads the data when the server has not loaded it yet. An environment with
 * entities of its own stays as it is: only an empty store or the prototype's data is replaced.
 */
const loadOnFirstVisit = async () => {
  if (state !== 'unknown') return;
  try {
    const { loadedAt, entityCount, hasPrototypeAlerts } = await getStatus();
    if (state !== 'unknown') return;
    if (loadedAt || (entityCount > 0 && !hasPrototypeAlerts)) {
      setState('ready');
      return;
    }
    setState('loading');
    await load();
  } catch (err) {
    showError(err);
  }
  setState('ready');
};

/**
 * Whether the prototype pages can render: `false` while the mock data loads for the first time.
 * The first page to mount starts the load.
 */
export const useIsMockDataReady = (): boolean => {
  const current = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    loadOnFirstVisit();
  }, []);
  return current === 'ready';
};

/** Loads the data again with the current time, then reloads the page to show it. */
export const reloadMockData = async () => {
  const { notifications } = KibanaServices.get();
  if (state === 'loading') return;
  setState('loading');
  const toast = notifications.toasts.addInfo(
    {
      title: i18n.translate('xpack.securitySolution.entityAnalytics.prototypeMockData.reloading', {
        defaultMessage: 'Reloading mock data…',
      }),
    },
    { toastLifeTimeMs: 5 * 60 * 1000 }
  );
  try {
    await load();
    window.location.reload();
  } catch (err) {
    notifications.toasts.remove(toast);
    showError(err);
    setState('ready');
  }
};
