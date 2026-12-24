/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ScoutLogger } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type {
  AlertEpisodeStatus,
  AlertEvent,
  AlertEventStatus,
  AlertEventType,
} from '../../../../server/resources/datastreams/alert_events';

export interface RuleEventFilter {
  status?: AlertEventStatus;
  type?: AlertEventType;
  episodeStatus?: AlertEpisodeStatus;
  /** Max events to return; defaults to 100. */
  size?: number;
}

export interface RuleEventSourceFilter {
  /** Exact-match filters on `data.<key>` (the `data` field is flattened). */
  data?: Record<string, string>;
}

export interface RuleEventsCleanUpFilter extends RuleEventSourceFilter {
  ruleId?: string;
  source?: string;
}

/**
 * Test-time accessor for the alerting_v2 `.rule-events` data stream.
 */
export interface RuleEventsApiService {
  find: (ruleId: string, filter?: RuleEventFilter) => Promise<AlertEvent[]>;
  /** Latest director-processed event per `group_hash` for a rule. */
  getLatestEpisodeStates: (ruleId: string) => Promise<Map<string, AlertEvent>>;
  /** Finds an alert event by `group_hash` (used for external alerts with no `rule.id`). */
  findByGroupHash: (groupHash: string) => Promise<AlertEvent | undefined>;
  /** Finds alert events written for an external `source` (no `rule.id`), oldest first. */
  findBySource: (source: string, filter?: RuleEventSourceFilter) => Promise<AlertEvent[]>;
  /**
   * Bulk-seed alert events directly into the `.rule-events` data stream.
   */
  seed: (events: AlertEvent[]) => Promise<void>;
  /**
   * Removes documents from the `.rule-events` data stream.
   * Pass `ruleId`, `source` or `data` to delete only those events; omit all to wipe the stream.
   */
  cleanUp: (filter?: RuleEventsCleanUpFilter) => Promise<void>;
}

export const getRuleEventsApiService = ({
  log,
  esClient,
}: {
  log: ScoutLogger;
  esClient: EsClient;
}): RuleEventsApiService => {
  const find: RuleEventsApiService['find'] = (ruleId, filter = {}) =>
    measurePerformanceAsync(log, 'ruleEvents.find', async () => {
      await esClient.indices.refresh({ index: ALERT_EVENTS_DATA_STREAM });
      const must: object[] = [{ term: { 'rule.id': ruleId } }];
      if (filter.type) must.push({ term: { type: filter.type } });
      if (filter.status) must.push({ term: { status: filter.status } });
      if (filter.episodeStatus) {
        must.push({ term: { 'episode.status': filter.episodeStatus } });
      }

      const result = await esClient.search<AlertEvent>({
        index: ALERT_EVENTS_DATA_STREAM,
        query: { bool: { filter: must } },
        sort: [{ '@timestamp': 'asc' }],
        size: filter.size ?? 100,
      });
      return result.hits.hits.map((hit) => hit._source as AlertEvent);
    });

  const getLatestEpisodeStates: RuleEventsApiService['getLatestEpisodeStates'] = (ruleId) =>
    measurePerformanceAsync(log, 'ruleEvents.getLatestEpisodeStates', async () => {
      await esClient.indices.refresh({ index: ALERT_EVENTS_DATA_STREAM });
      const result = await esClient.search<AlertEvent>({
        index: ALERT_EVENTS_DATA_STREAM,
        query: {
          bool: {
            filter: [
              { term: { 'rule.id': ruleId } },
              { term: { type: 'alert' } },
              { exists: { field: 'episode.status' } },
            ],
          },
        },
        sort: [{ '@timestamp': 'desc' }],
        size: 100,
        collapse: { field: 'group_hash' },
      });

      const stateMap = new Map<string, AlertEvent>();
      for (const hit of result.hits.hits) {
        const doc = hit._source as AlertEvent;
        stateMap.set(doc.group_hash, doc);
      }
      return stateMap;
    });

  const findByGroupHash: RuleEventsApiService['findByGroupHash'] = (groupHash) =>
    measurePerformanceAsync(log, 'ruleEvents.findByGroupHash', async () => {
      await esClient.indices.refresh({ index: ALERT_EVENTS_DATA_STREAM });
      const result = await esClient.search<AlertEvent>({
        index: ALERT_EVENTS_DATA_STREAM,
        size: 1,
        query: { term: { group_hash: groupHash } },
      });
      return result.hits.hits[0]?._source;
    });

  const toDataFilters = (data: RuleEventSourceFilter['data'] = {}) =>
    Object.entries(data).map(([key, value]) => ({ term: { [`data.${key}`]: value } }));

  const findBySource: RuleEventsApiService['findBySource'] = (source, filter = {}) =>
    measurePerformanceAsync(log, 'ruleEvents.findBySource', async () => {
      await esClient.indices.refresh({ index: ALERT_EVENTS_DATA_STREAM });
      const dataFilters = toDataFilters(filter.data);
      const result = await esClient.search<AlertEvent>({
        index: ALERT_EVENTS_DATA_STREAM,
        query: { bool: { filter: [{ term: { source } }, ...dataFilters] } },
        sort: [{ '@timestamp': 'asc' }],
        size: 100,
      });
      return result.hits.hits.map((hit) => hit._source as AlertEvent);
    });

  const seed: RuleEventsApiService['seed'] = (events) =>
    measurePerformanceAsync(log, 'ruleEvents.seed', async () => {
      if (events.length === 0) return;
      await esClient.bulk({
        operations: events.flatMap((doc) => [
          { create: { _index: ALERT_EVENTS_DATA_STREAM } },
          doc,
        ]),
        refresh: true,
      });
    });

  const cleanUp: RuleEventsApiService['cleanUp'] = (filter = {}) =>
    measurePerformanceAsync(log, `dataStream[${ALERT_EVENTS_DATA_STREAM}].cleanUp`, async () => {
      const filters = [
        ...(filter.ruleId ? [{ term: { 'rule.id': filter.ruleId } }] : []),
        ...(filter.source ? [{ term: { source: filter.source } }] : []),
        ...toDataFilters(filter.data),
      ];
      await esClient.deleteByQuery(
        {
          index: ALERT_EVENTS_DATA_STREAM,
          query: filters.length > 0 ? { bool: { filter: filters } } : { match_all: {} },
          refresh: true,
          wait_for_completion: true,
          conflicts: 'proceed',
        },
        { ignore: [404] }
      );
    });

  return { find, getLatestEpisodeStates, findByGroupHash, findBySource, seed, cleanUp };
};
