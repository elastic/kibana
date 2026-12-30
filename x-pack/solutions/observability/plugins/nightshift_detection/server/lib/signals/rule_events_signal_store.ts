/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { AlertingServerStart } from '@kbn/alerting-v2-plugin/server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { Logger as CoreLogger, PluginStart } from '@kbn/core-di';
import { Request } from '@kbn/core-di-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { inject, injectable } from 'inversify';
import { DETECTION_SIGNAL_SOURCE } from '../../../common/constants';
import {
  storedDetectionSignalSchema,
  type DetectionSignal,
} from '../../../common/detection_signal';
import { DetectionEngineSystemClient } from '../engine/tokens';
import { getErrorMessage } from '../errors/get_error_message';
import { getSeriesKey, type SeriesId } from '../strategies/series_key';
import type { DetectionSignalReading } from '../strategies/types';
import type { DetectionSignalStore, WriteSignalsResult } from './signal_store';
import { getSeriesFingerprint } from './wrap_reading';

const BUCKET_START_FIELD = 'signal.bucket_start';
/** One history read returns at most this many readings, the newest. */
const MAX_HISTORY_READINGS = 10_000;
/** Signals written at the same time; Alerting v2 takes one signal per call. */
const WRITE_CONCURRENCY = 10;

type SignalEventsWriter = Pick<
  Awaited<ReturnType<AlertingServerStart['getAlertEventsClientWithRequest']>>,
  'createSignalEvent'
>;

/** Matches the signals of the given series: the fingerprint, and the source or no source at all. */
function getSeriesFilter(series: SeriesId[]): QueryDslQueryContainer {
  return {
    bool: {
      minimum_should_match: 1,
      should: series.map(({ fingerprint, source_id: sourceId }) => ({
        bool: {
          filter: [
            { term: { 'data.fingerprint': fingerprint } },
            ...(sourceId !== undefined ? [{ term: { 'data.source_id': sourceId } }] : []),
          ],
          ...(sourceId === undefined
            ? { must_not: [{ exists: { field: 'data.source_id' } }] }
            : {}),
        },
      })),
    },
  };
}

/**
 * Detection signals in `.rule-events`, written through Alerting v2's `createSignalEvent` and read
 * back with the engine's system client. Alerting v2 owns the data stream, its template and its
 * retention; this store installs nothing.
 *
 * Legacy writes have no document ID. Triage publishes with a stable ID for the reading.
 */
@injectable()
export class RuleEventsSignalStore implements DetectionSignalStore {
  constructor(
    @inject(Request) private readonly request: KibanaRequest,
    @inject(PluginStart<AlertingServerStart>('alertingVTwo'))
    private readonly alerting: {
      getAlertEventsClientWithRequest(request: KibanaRequest): Promise<SignalEventsWriter>;
    },
    @inject(PluginStart<SpacesPluginStart>('spaces'))
    private readonly spaces: {
      spacesService: Pick<SpacesPluginStart['spacesService'], 'getSpaceId'>;
    },
    @inject(DetectionEngineSystemClient) private readonly esClient: ElasticsearchClient,
    @inject(CoreLogger) private readonly logger: Logger
  ) {}

  /**
   * Writes the signals, at most {@link WRITE_CONCURRENCY} at a time, and reports the ones that
   * failed. Alerting v2 stores a signal in the space of the request, so a batch with a signal of
   * another space is refused before anything is written. A signal stored under another series
   * than the one it was wrapped for still counts as failed, as a last check.
   */
  public async write(signals: DetectionSignal[]): Promise<WriteSignalsResult> {
    return this.writeSignals(signals);
  }

  private async writeSignals(
    signals: DetectionSignal[],
    documentId?: string
  ): Promise<WriteSignalsResult> {
    const failures: WriteSignalsResult['failures'] = [];
    if (signals.length === 0) {
      return { written: 0, failures };
    }

    const failAll = (reason: string): WriteSignalsResult => ({
      written: 0,
      failures: signals.map((signal) => ({ fingerprint: signal.data.fingerprint, reason })),
    });

    let requestSpaceId: string;
    let client: SignalEventsWriter;
    try {
      requestSpaceId = this.spaces.spacesService.getSpaceId(this.request);
      client = await this.alerting.getAlertEventsClientWithRequest(this.request);
    } catch (error) {
      // The run reports failures per signal; a throw here would lose the batch's list.
      return failAll(`could not reach Alerting v2: ${getErrorMessage(error)}`);
    }

    if (signals.some((signal) => signal.space_id !== requestSpaceId)) {
      return failAll(`the request is in space ${requestSpaceId}, and a signal of the batch is not`);
    }

    for (let start = 0; start < signals.length; start += WRITE_CONCURRENCY) {
      const batch = signals.slice(start, start + WRITE_CONCURRENCY);
      const reasons = await Promise.all(
        batch.map(async (signal) => {
          try {
            const event = {
              source: signal.source,
              fingerprint: getSeriesFingerprint(signal.data),
              status: signal.status,
              severity: signal.severity,
              timestamp: signal.scheduled_timestamp,
              data: signal.data,
            };
            const { group_hash: groupHash } = documentId
              ? await client.createSignalEvent(event, { documentId })
              : await client.createSignalEvent(event);

            return groupHash === signal.group_hash
              ? undefined
              : `stored in series ${groupHash}, not ${signal.group_hash}: the request is not in the space of the signal`;
          } catch (error) {
            return getErrorMessage(error);
          }
        })
      );

      reasons.forEach((reason, index) => {
        if (reason !== undefined) {
          failures.push({ fingerprint: batch[index].data.fingerprint, reason });
        }
      });
    }

    return { written: signals.length - failures.length, failures };
  }

  public async publish(
    signal: DetectionSignal,
    readingId: string,
    recovering = false
  ): Promise<void> {
    const spaceId = this.spaces.spacesService.getSpaceId(this.request);
    if (signal.space_id !== spaceId) {
      throw new Error('Triage signal belongs to another space');
    }
    const documentId = createHash('sha256')
      .update(JSON.stringify([signal.source, spaceId, readingId]))
      .digest('hex');
    if (recovering) {
      const { _shards: shards } = await this.esClient.indices.refresh({
        index: ALERT_EVENTS_DATA_STREAM,
        ignore_unavailable: true,
      });
      if ((shards?.failed ?? 0) > 0) {
        throw new Error('Could not refresh the published signals before retrying');
      }
    }
    const { hits, timed_out: timedOut } = await this.esClient.search({
      index: ALERT_EVENTS_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: 1,
      _source: false,
      query: {
        bool: { filter: [{ ids: { values: [documentId] } }, { term: { space_id: spaceId } }] },
      },
    });
    if (timedOut) {
      throw new Error('Could not verify whether the triage signal was published');
    }
    if (hits.hits.length > 0) {
      return;
    }
    const { failures } = await this.writeSignals([signal], documentId);
    if (failures.length > 0) {
      throw new Error(failures[0].reason);
    }
  }

  /** Reads one strategy's readings back, keyed by series, oldest first. */
  public async readHistory({
    spaceId,
    strategy,
    strategyVersion,
    series,
    from,
    to,
    abortSignal,
  }: {
    spaceId: string;
    strategy: string;
    strategyVersion: number;
    series: SeriesId[];
    from: number;
    to: number;
    abortSignal?: AbortSignal;
  }): Promise<Map<string, DetectionSignalReading[]>> {
    const history = new Map<string, DetectionSignalReading[]>();
    if (series.length === 0) {
      return history;
    }

    // `data` is `flattened`, so the bucket start is read from `_source` by a runtime field, the
    // approach of the metric series reader in `significant_events`.
    const response = await this.esClient.search(
      {
        index: ALERT_EVENTS_DATA_STREAM,
        size: MAX_HISTORY_READINGS,
        track_total_hits: true,
        query: {
          bool: {
            filter: [
              { term: { type: 'signal' } },
              { term: { source: DETECTION_SIGNAL_SOURCE } },
              { term: { space_id: spaceId } },
              // A reading is written after its bucket starts, so this indexed bound never leaves one
              // out, and it spares the runtime field every document older than the window.
              { range: { scheduled_timestamp: { gte: from, format: 'epoch_millis' } } },
              { term: { 'data.strategy': strategy } },
              { term: { 'data.strategy_version': strategyVersion } },
              // The whole series, not only the fingerprint: another source with the same fingerprint
              // must not take the read's limit.
              getSeriesFilter(series),
              { range: { [BUCKET_START_FIELD]: { gte: from, lt: to, format: 'epoch_millis' } } },
            ],
          },
        },
        // Newest first, so a read that hits the limit keeps the most recent baseline. A window read
        // again stores its readings again under a later scheduled time; the latest write comes
        // first, and it is the one the dedupe below keeps.
        sort: [{ [BUCKET_START_FIELD]: 'desc' }, { scheduled_timestamp: 'desc' }],
        runtime_mappings: {
          [BUCKET_START_FIELD]: {
            type: 'date',
            script: {
              source: `
              def start = params._source?.data?.bucket_start;
              if (start != null) { emit(((Number) start).longValue()); }
            `,
            },
          },
        },
      },
      { signal: abortSignal }
    );

    const total =
      typeof response.hits.total === 'number' ? response.hits.total : response.hits.total?.value;
    if (total !== undefined && total > MAX_HISTORY_READINGS) {
      // Sorted newest first, so the oldest readings are the ones left out.
      this.logger.warn(
        `History of ${strategy} in [${spaceId}] has ${total} readings; only the newest ${MAX_HISTORY_READINGS} were read`
      );
    }

    // A window written twice stores each of its signals twice; the first hit is the latest write.
    const seen = new Set<string>();
    const skipped: string[] = [];

    for (const hit of response.hits.hits) {
      const parsed = storedDetectionSignalSchema.safeParse(hit._source);
      if (!parsed.success) {
        // A document an older or newer build wrote in another shape must not fail the whole read;
        // the history is a baseline, and one reading missing from it is not worth stopping a run.
        skipped.push(parsed.error.message);
        continue;
      }

      const {
        strategy: _strategy,
        strategy_version: _strategyVersion,
        ...reading
      } = parsed.data.data;

      const seriesKey = getSeriesKey(reading);
      const key = `${parsed.data.group_hash}:${reading.bucket_start}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      const readings = history.get(seriesKey) ?? [];
      const { status, severity } = parsed.data;
      readings.push({ status, ...(severity !== undefined ? { severity } : {}), ...reading });
      history.set(seriesKey, readings);
    }

    // Back to oldest first.
    history.forEach((readings) => readings.reverse());

    if (skipped.length > 0) {
      // Once per read: every run reads again, so a warning per document would flood the log.
      this.logger.warn(
        `Skipped ${skipped.length} stored signals of ${strategy} in [${spaceId}] that do not parse; the first: ${skipped[0]}`
      );
    }

    return history;
  }

  /** Reads the newest signal of each series of the space, newest first. */
  public async readNewest({
    spaceId,
    limit,
    abortSignal,
  }: {
    spaceId: string;
    limit: number;
    abortSignal?: AbortSignal;
  }): Promise<DetectionSignal[]> {
    const response = await this.esClient.search(
      {
        index: ALERT_EVENTS_DATA_STREAM,
        size: limit,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [
              { term: { type: 'signal' } },
              { term: { source: DETECTION_SIGNAL_SOURCE } },
              { term: { space_id: spaceId } },
            ],
          },
        },
        // One hit per series, so `limit` spans that many series; it also drops the copies a window
        // re-read after a crash writes. A tick writes one signal per minute of a series, all with
        // its schedule time, so the bucket start picks the newest minute. `data` is `flattened`, so
        // it sorts as a string: epoch milliseconds keep the same length, so that is numeric order.
        collapse: { field: 'group_hash' },
        sort: [
          { scheduled_timestamp: 'desc' },
          { 'data.bucket_start': 'desc' },
          { group_hash: 'asc' },
        ],
      },
      { signal: abortSignal }
    );

    const signals: DetectionSignal[] = [];
    let skipped = 0;
    for (const hit of response.hits.hits) {
      const parsed = storedDetectionSignalSchema.safeParse(hit._source);
      if (parsed.success) {
        signals.push(parsed.data);
      } else {
        skipped += 1;
      }
    }

    if (skipped > 0) {
      this.logger.warn(`Skipped ${skipped} newest signals in [${spaceId}] that do not parse`);
    }

    return signals;
  }
}
