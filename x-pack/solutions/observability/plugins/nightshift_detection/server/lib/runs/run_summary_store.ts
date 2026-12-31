/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { Logger as CoreLogger } from '@kbn/core-di';
import { CoreStart } from '@kbn/core-di-server';
import { inject, injectable } from 'inversify';
import type { RunSummary, StrategyRunSummary } from '../../../common/run_summary';
import { DetectionEngineSystemClient } from '../engine/tokens';
import { getErrorMessage } from '../errors/get_error_message';
import { RUN_SUMMARIES_DATA_STREAM, type RunSummaryMappings } from './run_summaries_data_stream';

const ONE_HOUR_MS = 60 * 60_000;
/** More than the runs of an hour, manual ticks included. */
const MAX_SUMMARIES_PER_HOUR = 500;
/** Core retries its setup without end while the cluster is busy, and a tick awaits the write. */
const WRITE_TIMEOUT_MS = 10_000;

/** The fields of a run summary health reads; the rest stay in Elasticsearch. */
export type HealthRunSummary = Pick<
  RunSummary,
  '@timestamp' | 'started_at' | 'status' | 'error' | 'events'
> & {
  strategies: Array<Pick<StrategyRunSummary, 'id' | 'signals' | 'error' | 'notes'>>;
};

const HEALTH_FIELDS = [
  '@timestamp',
  'started_at',
  'status',
  'error',
  'events',
  'strategies.id',
  'strategies.signals',
  'strategies.error',
  // Each strategy's health shows its last run's notes.
  'strategies.notes',
];

/** What health reads: the last hour of runs and the day's sums. */
export interface RecentRunSummaries {
  /** Newest first. */
  lastHour: HealthRunSummary[];
  /** Triager calls since midnight UTC. */
  triagerCallsToday: number;
  /** Triager cost since midnight UTC, in US dollars. */
  costTodayUsd: number;
}

/**
 * The run summaries of every space, as kibana_system: written through Core's data stream client,
 * which installs the template on the first write, and read with the engine's system client, which
 * never creates the stream.
 */
@injectable()
export class RunSummaryStore {
  constructor(
    @inject(CoreStart('dataStreams'))
    private readonly dataStreams: Pick<DataStreamsStart, 'initializeClient'>,
    @inject(DetectionEngineSystemClient) private readonly esClient: ElasticsearchClient,
    @inject(CoreLogger) private readonly logger: Logger
  ) {}

  /**
   * Stores one run's summary, giving up after `WRITE_TIMEOUT_MS`. Never throws: summaries are best
   * effort, so a failed or slow write is logged and the run, its signals and its generator state
   * are not affected.
   */
  public async write(summary: RunSummary): Promise<void> {
    const { run_id: runId, space_id: spaceId } = summary;

    const deadline = performance.now() + WRITE_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timed_out'>((resolve) => {
      timer = setTimeout(() => resolve('timed_out'), WRITE_TIMEOUT_MS);
    });
    try {
      // Core's setup takes no abort signal, so a write that loses the race still runs to its end.
      const outcome = await Promise.race([this.store(summary, deadline), timeout]);
      if (outcome === 'timed_out') {
        this.logger.warn(
          `Gave up storing the summary of run [${runId}] in space [${spaceId}] after ${WRITE_TIMEOUT_MS}ms`
        );
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Writes the summary; never rejects, so a write abandoned by `write` fails quietly. A summary
   * whose deadline passed while Core's setup retried is dropped as `timed_out`, so a cluster that
   * recovers is not flooded with the summaries of every tick that gave up.
   */
  private async store(summary: RunSummary, deadline: number): Promise<'settled' | 'timed_out'> {
    const { run_id: runId, space_id: spaceId } = summary;
    try {
      const client = await this.dataStreams.initializeClient<RunSummaryMappings, RunSummary>(
        RUN_SUMMARIES_DATA_STREAM
      );
      if (performance.now() >= deadline) {
        return 'timed_out';
      }
      // Not refreshed: health tolerates a summary that shows up a second late.
      const { errors, items } = await client.create({ documents: [summary], refresh: false });
      if (errors) {
        const [{ create }] = items;
        throw new Error(create?.error?.reason ?? 'the write was refused');
      }
    } catch (error) {
      this.logger.warn(
        `Could not store the summary of run [${runId}] in space [${spaceId}]: ${getErrorMessage(
          error
        )}`
      );
    }

    return 'settled';
  }

  /** The space's newest `size` runs, newest first. */
  public async list({ spaceId, size }: { spaceId: string; size: number }): Promise<RunSummary[]> {
    const { hits } = await this.esClient.search<RunSummary>({
      index: RUN_SUMMARIES_DATA_STREAM,
      ignore_unavailable: true,
      allow_no_indices: true,
      // Runs read from some shards could hide the newest ones, or say the space has none.
      allow_partial_search_results: false,
      query: { bool: { filter: [{ term: { space_id: spaceId } }] } },
      size,
      track_total_hits: false,
      sort: [{ '@timestamp': 'desc' }],
    });

    return hits.hits.flatMap(({ _source: source }) => (source ? [source] : []));
  }

  /** The space's runs of the last hour, and its triager calls and cost since midnight UTC. */
  public async readRecent({
    spaceId,
    now,
  }: {
    spaceId: string;
    now: number;
  }): Promise<RecentRunSummaries> {
    const hourAgo = now - ONE_HOUR_MS;
    const midnight = new Date(now).setUTCHours(0, 0, 0, 0);
    const sinceGte = (from: number): estypes.QueryDslQueryContainer => ({
      range: { '@timestamp': { gte: from, format: 'epoch_millis' } },
    });

    const { hits, aggregations } = await this.esClient.search<
      Omit<HealthRunSummary, 'strategies'> & { strategies?: HealthRunSummary['strategies'] },
      Record<'today', { triager_calls: { value: number }; cost_usd: { value: number } }>
    >({
      index: RUN_SUMMARIES_DATA_STREAM,
      _source: HEALTH_FIELDS,
      ignore_unavailable: true,
      allow_no_indices: true,
      // Health read from some shards could call an active space stalled or hide its failures.
      allow_partial_search_results: false,
      query: {
        bool: { filter: [{ term: { space_id: spaceId } }, sinceGte(Math.min(hourAgo, midnight))] },
      },
      // The sums cover the day, the hits only the last hour.
      aggs: {
        today: {
          filter: sinceGte(midnight),
          aggs: {
            triager_calls: { sum: { field: 'triager.calls' } },
            cost_usd: { sum: { field: 'cost.usd' } },
          },
        },
      },
      post_filter: sinceGte(hourAgo),
      size: MAX_SUMMARIES_PER_HOUR,
      track_total_hits: false,
      sort: [{ '@timestamp': 'desc' }],
    });

    // No aggregations when the stream does not exist yet.
    const { triager_calls: triagerCalls, cost_usd: costUsd } = aggregations?.today ?? {};

    return {
      // Source filtering can leave out the empty `strategies` of a busy run.
      lastHour: hits.hits.flatMap(({ _source: source }) =>
        source ? [{ ...source, strategies: source.strategies ?? [] }] : []
      ),
      triagerCallsToday: triagerCalls?.value ?? 0,
      costTodayUsd: costUsd?.value ?? 0,
    };
  }
}
