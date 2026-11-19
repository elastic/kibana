/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { MappingProperty } from '@elastic/elasticsearch/lib/api/types';
import type { KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import { getLatestEntitiesIndexName } from '@kbn/entity-store/common';
import { hashEuid } from '@kbn/entity-store/common/domain/euid';
import { DEFAULT_ALERTS_INDEX } from '../../common/constants';
import { getRiskScoreTimeSeriesIndex } from '../../common/entity_analytics/risk_engine/indices';
import { WATCHLISTS_URL } from '../../common/entity_analytics/watchlists/constants';
import { FACELIFT_WATCHLISTS } from './corpus';
import { buildCorpusEntities, toAlertDocs, toEntityDoc, toRiskHistoryDocs } from './build_docs';

const ENTITY_TYPES = ['user', 'host', 'service'] as const;
const PUBLIC_VERSION = '2023-10-31';
const INTERNAL_VERSION = '2';
const ENTITY_STORE_API = '/api/security/entity_store';
const ENTITY_STORE_INTERNAL_API = '/internal/security/entity_store';
/** Marks the prototype's alerts, so a reload replaces them and leaves any others alone. */
const ALERT_TAG = 'ea-vision-prototype';

const WATCHLIST_DESCRIPTIONS: Record<string, string> = {
  'Privileged users': 'Admins and accounts with standing elevated access',
  'Departing employees': 'People who gave notice or whose contract ends this quarter',
  'My custom watchlist': 'Entities picked for a closer look',
};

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
        riskModifier: name === 'Privileged users' ? 1.5 : 1.2,
      });
      ids[name] = created.id;
      log.info(`Created watchlist "${name}"`);
    }
  }
  return ids;
};

const KEYWORD: MappingProperty = { type: 'keyword' };
const FLOAT: MappingProperty = { type: 'float' };

const RISK_HISTORY_MAPPINGS: Record<string, MappingProperty> = {
  '@timestamp': { type: 'date' },
  ...Object.fromEntries(
    ENTITY_TYPES.map((type): [string, MappingProperty] => [
      type,
      {
        properties: {
          name: KEYWORD,
          risk: {
            properties: {
              id_field: KEYWORD,
              id_value: KEYWORD,
              score_type: KEYWORD,
              calculated_level: KEYWORD,
              calculated_score: FLOAT,
              calculated_score_norm: FLOAT,
            },
          },
        },
      },
    ])
  ),
};

/**
 * The risk engine creates the score history data stream when it is enabled; it stays off here
 * (it would rescore the corpus), so the loader creates a plain index under the same name.
 */
const ensureRiskHistoryIndex = async ({ esClient, spaceId }: LoadDeps): Promise<string> => {
  const index = getRiskScoreTimeSeriesIndex(spaceId);
  if (!(await esClient.indices.exists({ index }))) {
    await esClient.indices.create({ index, mappings: { properties: RISK_HISTORY_MAPPINGS } });
  }
  return index;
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

const bulkIndex = async (
  esClient: Client,
  index: string,
  docs: Array<{ id?: string; doc: object }>,
  op: 'index' | 'create' = 'index'
) => {
  const chunkSize = 2000;
  for (let i = 0; i < docs.length; i += chunkSize) {
    const operations = docs
      .slice(i, i + chunkSize)
      .flatMap(({ id, doc }) => [{ [op]: { _index: index, ...(id ? { _id: id } : {}) } }, doc]);
    const response = await esClient.bulk({ operations, refresh: false });
    if (response.errors) {
      const firstError = response.items.find((item) => Object.values(item)[0]?.error);
      throw new Error(
        `Bulk indexing into ${index} failed: ${JSON.stringify(
          Object.values(firstError ?? {})[0]?.error
        )}`
      );
    }
  }
  await esClient.indices.refresh({ index });
};

export const loadEaVisionData = async (deps: LoadDeps) => {
  const { esClient, log, spaceId } = deps;
  const now = Date.now();

  await ensureEntityStore(deps);
  await stopMaintainers(deps);
  const watchlistIds = await ensureWatchlists(deps);
  const alertsIndex = await ensureAlertsIndex(deps);
  const riskHistoryIndex = await ensureRiskHistoryIndex(deps);
  const entitiesIndex = getLatestEntitiesIndexName(spaceId);

  log.info('Removing previously loaded data');
  await esClient.deleteByQuery({
    index: entitiesIndex,
    query: { match_all: {} },
    refresh: true,
    conflicts: 'proceed',
  });
  await esClient.deleteByQuery({
    index: alertsIndex,
    query: { term: { 'kibana.alert.rule.tags': ALERT_TAG } },
    refresh: true,
    conflicts: 'proceed',
  });
  await esClient.deleteByQuery({
    index: riskHistoryIndex,
    query: { match_all: {} },
    refresh: true,
    conflicts: 'proceed',
  });

  const entities = buildCorpusEntities();

  await bulkIndex(
    esClient,
    entitiesIndex,
    entities.map((entity) => ({
      id: hashEuid(entity.entityId),
      doc: toEntityDoc(entity, watchlistIds),
    }))
  );
  log.info(`Loaded ${entities.length} entities into ${entitiesIndex}`);

  const alerts = entities.flatMap((entity) =>
    toAlertDocs(entity, now, spaceId).map((doc) => ({
      doc: { ...doc, 'kibana.alert.rule.tags': [ALERT_TAG] },
    }))
  );
  await bulkIndex(esClient, alertsIndex, alerts, 'create');
  log.info(`Loaded ${alerts.length} alerts into ${alertsIndex}`);

  const riskHistory = entities.flatMap((entity) =>
    toRiskHistoryDocs(entity, now, watchlistIds).map((doc) => ({ doc }))
  );
  await bulkIndex(esClient, riskHistoryIndex, riskHistory, 'create');
  log.info(`Loaded ${riskHistory.length} risk scores into ${riskHistoryIndex}`);
};
