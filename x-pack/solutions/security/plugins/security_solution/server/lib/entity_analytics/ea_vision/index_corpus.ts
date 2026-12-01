/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * EA vision design prototype — the Elasticsearch half of loading its mock data: the corpus as
 * entities, alerts and risk score history of a space. The loader script and the server both use
 * it; the Kibana half (entity store, watchlists, alerts index) is theirs to do first.
 *
 * Every load leaves a marker with its time and the watchlist ids, so that the server can index
 * the corpus again on its own: its alerts and scores are relative to the time of the load.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { MappingProperty } from '@elastic/elasticsearch/lib/api/types';
import { getLatestEntitiesIndexName } from '@kbn/entity-store/common';
import { hashEuid } from '@kbn/entity-store/common/domain/euid';
import { DEFAULT_ALERTS_INDEX } from '../../../../common/constants';
import { getRiskScoreTimeSeriesIndex } from '../../../../common/entity_analytics/risk_engine/indices';
import {
  EA_VISION_ALERT_TAG,
  EA_VISION_ENTITY_TYPES,
  type EaVisionStatus,
} from '../../../../common/entity_analytics/ea_vision/constants';
import { buildCorpusEntities, toAlertDocs, toEntityDoc, toRiskHistoryDocs } from './build_docs';

/** One document per space with loaded mock data. Kibana's own user may write here. */
const MARKER_INDEX = '.entity_analytics.ea-vision-prototype';

interface Marker {
  spaceId: string;
  loadedAt: number;
  watchlistIds: Record<string, string>;
}

interface Log {
  info: (message: string) => void;
}

export interface IndexCorpusDeps {
  esClient: ElasticsearchClient;
  spaceId: string;
  /** The ids of the corpus watchlists by name. */
  watchlistIds: Record<string, string>;
  log: Log;
}

export const getAlertsAlias = (spaceId: string) => `${DEFAULT_ALERTS_INDEX}-${spaceId}`;

const KEYWORD: MappingProperty = { type: 'keyword' };
const FLOAT: MappingProperty = { type: 'float' };

const RISK_HISTORY_MAPPINGS: Record<string, MappingProperty> = {
  '@timestamp': { type: 'date' },
  ...Object.fromEntries(
    EA_VISION_ENTITY_TYPES.map((type): [string, MappingProperty] => [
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
const ensureRiskHistoryIndex = async (esClient: ElasticsearchClient, spaceId: string) => {
  const index = getRiskScoreTimeSeriesIndex(spaceId);
  if (!(await esClient.indices.exists({ index }))) {
    await esClient.indices.create({ index, mappings: { properties: RISK_HISTORY_MAPPINGS } });
  }
  return index;
};

const ensureMarkerIndex = async (esClient: ElasticsearchClient) => {
  if (!(await esClient.indices.exists({ index: MARKER_INDEX }))) {
    await esClient.indices.create({
      index: MARKER_INDEX,
      mappings: {
        properties: {
          spaceId: KEYWORD,
          loadedAt: { type: 'date' },
          watchlistIds: { type: 'object', enabled: false },
        },
      },
    });
  }
};

const bulkIndex = async (
  esClient: ElasticsearchClient,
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

const loadsInFlight = new Map<string, Promise<void>>();

/**
 * Replaces the mock data of the space with the corpus as of now. The entity store and the alerts
 * index of the space have to exist.
 *
 * Two first visitors, or a visitor and the refresh, may ask at once; loads that overlap would
 * each index the corpus after both removed the old data, so the later one joins the earlier.
 */
export const indexEaVisionCorpus = (deps: IndexCorpusDeps): Promise<void> => {
  const inFlight = loadsInFlight.get(deps.spaceId);
  if (inFlight) return inFlight;
  const load = replaceCorpus(deps).finally(() => loadsInFlight.delete(deps.spaceId));
  loadsInFlight.set(deps.spaceId, load);
  return load;
};

const replaceCorpus = async ({ esClient, spaceId, watchlistIds, log }: IndexCorpusDeps) => {
  const now = Date.now();
  const alertsIndex = getAlertsAlias(spaceId);
  if (!(await esClient.indices.existsAlias({ name: alertsIndex }))) {
    throw new Error(`The alerts index ${alertsIndex} does not exist`);
  }
  const riskHistoryIndex = await ensureRiskHistoryIndex(esClient, spaceId);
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
    query: { term: { 'kibana.alert.rule.tags': EA_VISION_ALERT_TAG } },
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
      doc: { ...doc, 'kibana.alert.rule.tags': [EA_VISION_ALERT_TAG] },
    }))
  );
  await bulkIndex(esClient, alertsIndex, alerts, 'create');
  log.info(`Loaded ${alerts.length} alerts into ${alertsIndex}`);

  const riskHistory = entities.flatMap((entity) =>
    toRiskHistoryDocs(entity, now, watchlistIds).map((doc) => ({ doc }))
  );
  await bulkIndex(esClient, riskHistoryIndex, riskHistory, 'create');
  log.info(`Loaded ${riskHistory.length} risk scores into ${riskHistoryIndex}`);

  await ensureMarkerIndex(esClient);
  const marker: Marker = { spaceId, loadedAt: now, watchlistIds };
  await esClient.index({ index: MARKER_INDEX, id: spaceId, document: marker, refresh: true });
};

export const getEaVisionStatus = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<EaVisionStatus> => {
  const alertsIndex = getAlertsAlias(spaceId);
  const [marker, entities, hasAlertsIndex] = await Promise.all([
    esClient.get<Marker>({ index: MARKER_INDEX, id: spaceId }, { ignore: [404] }),
    esClient.count({
      index: getLatestEntitiesIndexName(spaceId),
      ignore_unavailable: true,
      allow_no_indices: true,
    }),
    esClient.indices.existsAlias({ name: alertsIndex }),
  ]);
  const prototypeAlerts = hasAlertsIndex
    ? await esClient.count({
        index: alertsIndex,
        query: { term: { 'kibana.alert.rule.tags': EA_VISION_ALERT_TAG } },
      })
    : { count: 0 };
  return {
    loadedAt: marker._source?.loadedAt,
    entityCount: entities.count,
    hasPrototypeAlerts: prototypeAlerts.count > 0,
    hasAlertsIndex,
  };
};

/**
 * Indexes the corpus again in every space whose mock data is older than `maxAgeMs`, so the alerts
 * and scores of "the last 24 hours" stay there with nobody around. Several Kibana nodes may ask at
 * once: the one that moves the marker's time first does the work.
 */
export const refreshStaleEaVisionData = async (
  esClient: ElasticsearchClient,
  maxAgeMs: number,
  log: Log
) => {
  if (!(await esClient.indices.exists({ index: MARKER_INDEX }))) return;
  const { hits } = await esClient.search<Marker>({
    index: MARKER_INDEX,
    size: 100,
    seq_no_primary_term: true,
  });
  for (const hit of hits.hits) {
    const marker = hit._source;
    if (marker && Date.now() - marker.loadedAt > maxAgeMs) {
      const { spaceId, watchlistIds } = marker;
      try {
        await esClient.index({
          index: MARKER_INDEX,
          id: spaceId,
          document: { ...marker, loadedAt: Date.now() },
          if_seq_no: hit._seq_no,
          if_primary_term: hit._primary_term,
          refresh: true,
        });
      } catch (err) {
        // Another node got there first.
        if (err?.statusCode === 409) continue;
        throw err;
      }
      try {
        log.info(`Refreshing the EA vision prototype data of space "${spaceId}"`);
        await indexEaVisionCorpus({ esClient, spaceId, watchlistIds, log });
      } catch (err) {
        // The old time back, so that the next check tries again.
        await esClient.index({ index: MARKER_INDEX, id: spaceId, document: marker, refresh: true });
        throw err;
      }
    }
  }
};
