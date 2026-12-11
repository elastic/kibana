/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';

export interface FleetEndpointsProbeError {
  readonly message: string;
  readonly statusCode?: number;
  readonly type?: string;
  readonly reason?: string;
}

export interface FleetEndpointsProbeStep {
  readonly name: string;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly result?: Record<string, unknown>;
  readonly error?: FleetEndpointsProbeError;
}

export interface FleetEndpointsProbeReport {
  readonly index: string;
  /** True when every step the event bus depends on succeeded. */
  readonly ok: boolean;
  readonly steps: readonly FleetEndpointsProbeStep[];
}

interface ProbeEvent {
  readonly topic: string;
  readonly published_at: string;
}

/** Both reports, one per kind of index the events could live in. */
export interface FleetEndpointsProbeReports {
  readonly ok: boolean;
  /** `.kibana-*` names are hidden indices, not system indices. */
  readonly regularIndex: FleetEndpointsProbeReport;
  /** `.kibana_*` names match Elasticsearch's Kibana system index descriptor. */
  readonly systemIndex: FleetEndpointsProbeReport;
  /** Refresh settings of an index Kibana already uses, to compare with the two above. */
  readonly controlIndex: FleetEndpointsProbeReport;
}

const REGULAR_INDEX_PREFIX = '.kibana-pubsub-spike-';
const SYSTEM_INDEX_PREFIX = '.kibana_pubsub_spike_';

const LONG_POLL_TIMEOUT = '20s';
const WRITE_DELAY_MS = 500;
const EVENTS: readonly ProbeEvent[] = ['spike.a', 'spike.b', 'spike.a'].map((topic) => ({
  topic,
  published_at: new Date().toISOString(),
}));

const toProbeError = (err: unknown): FleetEndpointsProbeError => {
  const { meta } = (err ?? {}) as {
    meta?: {
      statusCode?: number;
      body?: { error?: { type?: string; reason?: string } };
    };
  };
  return {
    message: err instanceof Error ? err.message : String(err),
    statusCode: meta?.statusCode,
    type: meta?.body?.error?.type,
    reason: meta?.body?.error?.reason,
  };
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Records one probe step; never throws, so later steps still run and report. */
const runStep = async <T>(
  steps: FleetEndpointsProbeStep[],
  name: string,
  action: () => Promise<T>,
  describe: (value: T) => { ok: boolean; result: Record<string, unknown> }
): Promise<T | undefined> => {
  const startedAt = Date.now();
  try {
    const value = await action();
    steps.push({
      name,
      durationMs: Date.now() - startedAt,
      ...describe(value),
    });
    return value;
  } catch (err) {
    steps.push({
      name,
      ok: false,
      durationMs: Date.now() - startedAt,
      error: toProbeError(err),
    });
    return undefined;
  }
};

const seqNoRangeQuery = (
  after: number,
  upTo: number,
  topics: readonly string[]
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [{ terms: { topic: [...topics] } }, { range: { _seq_no: { gt: after, lte: upTo } } }],
  },
});

const hitSeqNos = (hits: ReadonlyArray<estypes.SearchHit<unknown>>) =>
  hits.map(({ _seq_no }) => _seq_no);

const REFRESH_SETTINGS = ['index.fast_refresh', 'index.refresh_interval', 'index.hidden'] as const;

/** Explicit and default values of the settings that decide how soon writes become searchable. */
const readRefreshSettings = async (
  esClient: ElasticsearchClient,
  index: string
): Promise<Record<string, unknown>> => {
  const response = await esClient.indices.getSettings({
    index,
    flat_settings: true,
    include_defaults: true,
  });
  return Object.fromEntries(
    Object.entries(response).map(([concreteIndex, { settings, defaults }]) => {
      const explicit = (settings ?? {}) as Record<string, unknown>;
      const implicit = (defaults ?? {}) as Record<string, unknown>;
      return [
        concreteIndex,
        Object.fromEntries(
          REFRESH_SETTINGS.map((key) => [
            key,
            { explicit: explicit[key] ?? null, default: implicit[key] ?? null },
          ])
        ),
      ];
    })
  );
};

/** An index Kibana already uses, for comparison with the spike's indices. */
const CONTROL_INDEX = '.kibana_task_manager';

/**
 * Checks, with the caller's client, that the Fleet checkpoint APIs behave as the durable event bus
 * needs: a single-shard index, a long poll that wakes up on writes, and a search that waits until
 * those writes are visible and supports ranges on `_seq_no`. Creates and deletes a throwaway index.
 */
export const probeFleetEndpoints = async (
  esClient: ElasticsearchClient,
  indexPrefix: string = REGULAR_INDEX_PREFIX
): Promise<FleetEndpointsProbeReport> => {
  const index = `${indexPrefix}${Date.now()}`;
  const steps: FleetEndpointsProbeStep[] = [];
  const mappings: estypes.MappingTypeMapping = {
    dynamic: false,
    properties: { topic: { type: 'keyword' }, published_at: { type: 'date' } },
  };

  try {
    const createdWithSettings = await runStep(
      steps,
      'createIndexWithSingleShardSettings',
      () =>
        esClient.indices.create({
          index,
          mappings,
          settings: {
            number_of_shards: 1,
            auto_expand_replicas: '0-1',
            hidden: true,
          },
        }),
      () => ({ ok: true, result: {} })
    );
    if (!createdWithSettings) {
      await runStep(
        steps,
        'createIndexWithoutSettings',
        () => esClient.indices.create({ index, mappings }),
        () => ({ ok: true, result: {} })
      );
    }

    await runStep(
      steps,
      'readIndexSettings',
      () => esClient.indices.getSettings({ index }),
      (response) => {
        const settings = response[index]?.settings?.index;
        const shards = Number(settings?.number_of_shards);
        return {
          ok: shards === 1,
          result: {
            numberOfShards: shards,
            hidden: settings?.hidden,
            replicas: settings?.number_of_replicas,
          },
        };
      }
    );

    await runStep(
      steps,
      'readRefreshSettings',
      () => readRefreshSettings(esClient, index),
      (result) => ({ ok: true, result })
    );

    const baseline = await runStep(
      steps,
      'readGlobalCheckpointWithoutWaiting',
      () => esClient.fleet.globalCheckpoints({ index, wait_for_advance: false }),
      ({ global_checkpoints: checkpoints }) => ({
        ok: checkpoints.length === 1,
        result: { globalCheckpoints: checkpoints },
      })
    );
    const baselineCheckpoint = baseline?.global_checkpoints[0] ?? -1;

    let firstWriteAt = 0;
    const longPoll = runStep(
      steps,
      'longPollGlobalCheckpointUntilWrite',
      () =>
        esClient.fleet.globalCheckpoints({
          index,
          wait_for_advance: true,
          checkpoints: [baselineCheckpoint],
          timeout: LONG_POLL_TIMEOUT,
        }),
      ({ global_checkpoints: checkpoints, timed_out: timedOut }) => ({
        ok: !timedOut && (checkpoints[0] ?? -1) > baselineCheckpoint,
        result: {
          globalCheckpoints: checkpoints,
          timedOut,
          msFromFirstWriteToWakeUp: firstWriteAt ? Date.now() - firstWriteAt : undefined,
        },
      })
    );

    await delay(WRITE_DELAY_MS);
    firstWriteAt = Date.now();
    await runStep(
      steps,
      'writeEventsWithoutRefresh',
      () =>
        esClient.bulk({
          operations: EVENTS.flatMap((event) => [{ index: { _index: index } }, event]),
        }),
      ({ errors, items }) => ({
        ok: !errors,
        result: { seqNos: items.map((item) => item.index?._seq_no) },
      })
    );
    await longPoll;

    const latest = await runStep(
      steps,
      'readGlobalCheckpointAfterWrites',
      () => esClient.fleet.globalCheckpoints({ index, wait_for_advance: false }),
      ({ global_checkpoints: checkpoints }) => ({
        ok: (checkpoints[0] ?? -1) >= baselineCheckpoint + EVENTS.length,
        result: { globalCheckpoints: checkpoints },
      })
    );
    const latestCheckpoint = latest?.global_checkpoints[0] ?? baselineCheckpoint + EVENTS.length;
    const allTopics = ['spike.a', 'spike.b'];

    await runStep(
      steps,
      'plainSearchRightAfterWrites',
      () =>
        esClient.search({
          index,
          seq_no_primary_term: true,
          query: seqNoRangeQuery(baselineCheckpoint, latestCheckpoint, allTopics),
        }),
      ({ hits }) => ({
        // Informational only: shows whether a plain search can miss events not yet refreshed.
        ok: true,
        result: { visibleSeqNos: hitSeqNos(hits.hits) },
      })
    );

    await runStep(
      steps,
      'fleetSearchWaitingForCheckpoint',
      () =>
        esClient.fleet.search({
          index,
          wait_for_checkpoints: [latestCheckpoint],
          allow_partial_search_results: false,
          seq_no_primary_term: true,
          sort: [{ _seq_no: 'asc' }],
          size: 10,
          query: seqNoRangeQuery(baselineCheckpoint, latestCheckpoint, allTopics),
        }),
      ({ hits }) => ({
        ok: hits.hits.length === EVENTS.length,
        result: { seqNos: hitSeqNos(hits.hits) },
      })
    );

    await runStep(
      steps,
      'fleetSearchSingleTopic',
      () =>
        esClient.fleet.search({
          index,
          wait_for_checkpoints: [latestCheckpoint],
          allow_partial_search_results: false,
          seq_no_primary_term: true,
          sort: [{ _seq_no: 'asc' }],
          size: 10,
          query: seqNoRangeQuery(baselineCheckpoint, latestCheckpoint, ['spike.a']),
        }),
      ({ hits }) => ({
        ok: hits.hits.length === EVENTS.filter(({ topic }) => topic === 'spike.a').length,
        result: { seqNos: hitSeqNos(hits.hits) },
      })
    );

    await runStep(
      steps,
      'writeThenExplicitRefresh',
      async () => {
        await esClient.index({ index, document: EVENTS[0] });
        const refreshStartedAt = Date.now();
        await esClient.indices.refresh({ index });
        return Date.now() - refreshStartedAt;
      },
      // Informational only: the cost of refreshing on demand instead of waiting for a refresh.
      (refreshMs) => ({ ok: true, result: { refreshMs } })
    );
  } finally {
    await runStep(
      steps,
      'deleteIndex',
      () => esClient.indices.delete({ index, ignore_unavailable: true }),
      () => ({ ok: true, result: {} })
    );
  }

  const optionalSteps = new Set(['createIndexWithSingleShardSettings']);
  return {
    index,
    ok: steps.every(({ name, ok }) => ok || optionalSteps.has(name)),
    steps,
  };
};

/** Probes a hidden `.kibana-*` index, then a `.kibana_*` system index. */
export const probeFleetEndpointsOnBothIndexKinds = async (
  esClient: ElasticsearchClient
): Promise<FleetEndpointsProbeReports> => {
  const regularIndex = await probeFleetEndpoints(esClient, REGULAR_INDEX_PREFIX);
  const systemIndex = await probeFleetEndpoints(esClient, SYSTEM_INDEX_PREFIX);
  const controlSteps: FleetEndpointsProbeStep[] = [];
  await runStep(
    controlSteps,
    'readRefreshSettings',
    () => readRefreshSettings(esClient, CONTROL_INDEX),
    (result) => ({ ok: true, result })
  );

  return {
    ok: regularIndex.ok && systemIndex.ok,
    regularIndex,
    systemIndex,
    controlIndex: { index: CONTROL_INDEX, ok: true, steps: controlSteps },
  };
};
