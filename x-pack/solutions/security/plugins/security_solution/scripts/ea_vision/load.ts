/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import { DEFAULT_ALERTS_INDEX } from '../../common/constants';
import { WATCHLISTS_URL } from '../../common/entity_analytics/watchlists/constants';
import {
  EA_VISION_ENTITY_TYPES as ENTITY_TYPES,
  EA_VISION_WATCHLIST_DESCRIPTIONS as WATCHLIST_DESCRIPTIONS,
  getEaVisionWatchlistRiskModifier,
} from '../../common/entity_analytics/ea_vision/constants';
import { FACELIFT_WATCHLISTS } from '../../common/entity_analytics/ea_vision/corpus';
import { indexEaVisionCorpus } from '../../server/lib/entity_analytics/ea_vision/index_corpus';

/**
 * EA vision design prototype — loads its mock data from the command line. The prototype also loads
 * it by itself (see `public/entity_analytics/prototype/mock_data.ts`): this does the same steps
 * with a user and a password instead of a browser session.
 */

const PUBLIC_VERSION = '2023-10-31';
const INTERNAL_VERSION = '2';
const ENTITY_STORE_API = '/api/security/entity_store';
const ENTITY_STORE_INTERNAL_API = '/internal/security/entity_store';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface LoadDeps {
  kbnClient: KbnClient;
  esClient: Client;
  log: ToolingLog;
  spaceId: string;
}

const publicRequest = <T>(
  kbnClient: KbnClient,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: object
) =>
  kbnClient
    .request<T>({
      method,
      path,
      body,
      headers: { 'elastic-api-version': PUBLIC_VERSION },
    })
    .then(({ data }) => data);

const internalRequest = <T>(
  kbnClient: KbnClient,
  method: 'GET' | 'PUT',
  path: string,
  body?: object
) =>
  kbnClient
    .request<T>({
      method,
      path,
      body,
      headers: { 'elastic-api-version': INTERNAL_VERSION, 'x-elastic-internal-origin': 'kibana' },
    })
    .then(({ data }) => data);

/** Installs the store for users, hosts and services and waits until it runs. */
const ensureEntityStore = async ({ kbnClient, log }: LoadDeps) => {
  const getStatus = () =>
    publicRequest<{ status: string }>(kbnClient, 'GET', `${ENTITY_STORE_API}/status`);
  let { status } = await getStatus();
  if (status === 'not_installed') {
    log.info('Installing the Entity Store');
    await publicRequest(kbnClient, 'POST', `${ENTITY_STORE_API}/install`, {
      entityTypes: ENTITY_TYPES,
    });
  } else if (status === 'stopped') {
    log.info('Starting the Entity Store');
    await publicRequest(kbnClient, 'PUT', `${ENTITY_STORE_API}/start`);
  }
  for (let attempt = 0; status !== 'running'; attempt++) {
    if (status === 'error' || attempt > 60) {
      throw new Error(`The Entity Store did not start (status: ${status})`);
    }
    await sleep(2000);
    ({ status } = await getStatus());
  }
  log.info('Entity Store is running');
};

/**
 * Stops the store's maintainers (risk scoring, watchlist sync, relationships): they would
 * recompute risk and watchlist membership from source data and overwrite the corpus.
 */
const stopMaintainers = async ({ kbnClient, log }: LoadDeps) => {
  const { maintainers } = await internalRequest<{
    maintainers: Array<{ id: string; taskStatus: string }>;
  }>(kbnClient, 'GET', `${ENTITY_STORE_INTERNAL_API}/entity_maintainers`);
  for (const { id, taskStatus } of maintainers) {
    if (taskStatus !== 'stopped') {
      await internalRequest(
        kbnClient,
        'PUT',
        `${ENTITY_STORE_INTERNAL_API}/entity_maintainers/stop/${id}`
      );
    }
  }
  log.info(`Stopped entity maintainers: ${maintainers.map(({ id }) => id).join(', ')}`);
};

/** Creates the corpus watchlists that don't exist yet; returns their ids by name. */
const ensureWatchlists = async ({ kbnClient, log }: LoadDeps): Promise<Record<string, string>> => {
  const existing = await publicRequest<Array<{ id?: string; name: string }>>(
    kbnClient,
    'GET',
    `${WATCHLISTS_URL}/list`
  );
  const ids: Record<string, string> = {};
  for (const name of FACELIFT_WATCHLISTS) {
    const found = existing.find((watchlist) => watchlist.name === name);
    if (found?.id) {
      ids[name] = found.id;
    } else {
      const created = await publicRequest<{ id: string }>(kbnClient, 'POST', WATCHLISTS_URL, {
        name,
        description: WATCHLIST_DESCRIPTIONS[name],
        riskModifier: getEaVisionWatchlistRiskModifier(name),
      });
      ids[name] = created.id;
      log.info(`Created watchlist "${name}"`);
    }
  }
  return ids;
};

/**
 * Security creates the alerts index for a space on its first alert. Without rules, the loader
 * asks the detection engine to create it.
 */
const ensureAlertsIndex = async ({ esClient, kbnClient, spaceId }: LoadDeps): Promise<string> => {
  const alias = `${DEFAULT_ALERTS_INDEX}-${spaceId}`;
  if (!(await esClient.indices.existsAlias({ name: alias }))) {
    await kbnClient.request({ method: 'POST', path: '/api/detection_engine/index' });
  }
  if (!(await esClient.indices.existsAlias({ name: alias }))) {
    throw new Error(`The alerts index ${alias} does not exist`);
  }
  return alias;
};

export const loadEaVisionData = async (deps: LoadDeps) => {
  const { esClient, log, spaceId } = deps;

  await ensureEntityStore(deps);
  await stopMaintainers(deps);
  const watchlistIds = await ensureWatchlists(deps);
  await ensureAlertsIndex(deps);
  await indexEaVisionCorpus({ esClient, spaceId, watchlistIds, log });
};
