/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { MAX_STREAMS_UNIT_STATS_COMPONENTS, type StreamsUnit } from '@kbn/streams-schema';
import { isEsqlUnknownIndexError } from '@kbn/storage-adapter';
import { chunk } from 'lodash';
import { StatusError } from '../streams/errors/status_error';
import { toEsqlRequest } from '../streams/helpers/esql';
import {
  ESQL_MAX_ROWS,
  FAILURE_STORE_OUTCOME,
  MAX_FAILURE_BREAKDOWN_ENTRIES,
  STATS_COLUMN,
  UNIT_METRICS_STREAM,
  UNIT_STATS_DEFAULT_WINDOW_MS,
  UNIT_STATS_REQUEST_TIMEOUT_MS,
} from './constants';
import { getDestinationAuthFailures, getNoAuthFailures } from './destination_auth_failures';
import { getDestinationDeliverySeries } from './destination_delivery_series';
import { toSearchError } from './errors/search_errors';
import { mostActionableFailure, STATS_ERROR_CODE, UnitStatsError } from './errors/unit_stats_error';
import { numberOrNull, stringOrNull, toRows, type EsqlRow } from './mappers/esql_rows';
import { toItemRate, type StatsRate } from './mappers/stats_values';
import {
  joinDestinationRows,
  mapDestinationStatsRows,
  noDestinationStats,
  withAuthFailures,
} from './mappers/map_destination_stats_result';
import { withDeliverySeries } from './mappers/map_delivery_series';
import { mapProcessorStatsRows, noProcessorStats } from './mappers/map_processor_stats_result';
import {
  mapSourceRequestRows,
  mapSourceRequestSeries,
  mapSourceStatsRows,
  noSourceRequestSeries,
  noSourceRequests,
  noSourceStats,
} from './mappers/map_source_stats_result';
import { readHeartbeatLastSeen, toUnitLiveness } from './mappers/map_unit_liveness';
import { buildDestinationCollectionsQuery } from './query_builders/build_destination_collections_query';
import { buildDestinationFailureCausesQuery } from './query_builders/build_destination_failure_causes_query';
import {
  buildDestinationRateQuery,
  buildDestinationSumsQuery,
} from './query_builders/build_destination_stats_queries';
import { buildProcessorSumsQuery } from './query_builders/build_processor_stats_queries';
import {
  buildSourceRateQuery,
  buildSourceRequestSeriesQuery,
  buildSourceRequestsQuery,
} from './query_builders/build_source_stats_queries';
import { buildStreamProbeQuery } from './query_builders/build_stream_probe_query';
import { buildUnitHeartbeatQuery } from './query_builders/build_unit_heartbeat_query';
import type { StatsQueryBaseParams } from './query_builders/filters';
import {
  defaultResults,
  resolveQueryRefs,
  type DestinationQueryRef,
  type ProcessorQueryRef,
  type QueryComponentRef,
  type SourceQueryRef,
} from './query_refs';
import { getSeriesBucketMs } from './utils/series_bucket';

/** A data stream or index a destination wrote to, and the documents that stayed in it. */
export interface DestinationCollection {
  name: string;
  documents: number;
}

/** What the exporter reported of some failed items of a destination, and their rate. */
export interface DestinationFailureCause {
  collection: string | null;
  reason: string | null;
  status_code: number | null;
  outcome: string | null;
  /** The document was rejected and the failure store of its data stream kept it. */
  kept_in_failure_store: boolean;
  rate: StatsRate;
}

/** The results of one kind, and the error when its queries failed. */
interface KindOutcome<TResult> {
  results: Record<string, TResult>;
  error?: UnitStatsError;
}

export class UnitStatsClient {
  constructor(
    private readonly dependencies: {
      esClient: ElasticsearchClient;
      logger: Logger;
    }
  ) {}

  async getStats({
    unitId,
    unit,
    request,
    now = new Date(),
  }: {
    unitId: string;
    unit: StreamsUnit.Configuration;
    request: StreamsUnit.StatsRequest;
    now?: Date;
  }): Promise<StreamsUnit.StatsResponse> {
    const configHash = request.filter?.config_hash;
    const window = request.filter?.time_range ?? {
      start: new Date(now.getTime() - UNIT_STATS_DEFAULT_WINDOW_MS).toISOString(),
      end: now.toISOString(),
    };
    const bucketMs = getSeriesBucketMs(Date.parse(window.end) - Date.parse(window.start));
    const baseParams: StatsQueryBaseParams = { unitId, window, configHash };

    // Omitted: every destination, processor and source in the unit, if one request can hold them. A
    // list, even an empty one, names exactly the components to answer for.
    const refs = request.components ?? this.getAllUnitRefs(unit);

    const { queryable, unqueryable } = resolveQueryRefs({ refs, unit });
    const { destinations, processors, sources } = defaultResults({ refs, unqueryable, bucketMs });

    const [destinationOutcome, processorOutcome, sourceOutcome] = await this.getComponentStats({
      baseParams,
      refs: queryable,
      bucketMs,
    });
    Object.assign(destinations, destinationOutcome?.results);
    Object.assign(processors, processorOutcome?.results);
    Object.assign(sources, sourceOutcome?.results);

    // Every kind that ran failed: there is nothing to return, so the request fails with the most
    // actionable error, and `createServerRoute` maps it to its HTTP status.
    const outcomes = [destinationOutcome, processorOutcome, sourceOutcome];
    const failures = outcomes.flatMap((outcome) => (outcome?.error ? [outcome.error] : []));
    const ranKinds = outcomes.filter(Boolean).length;
    if (failures.length > 0 && failures.length === ranKinds) {
      throw mostActionableFailure(failures);
    }

    return {
      components: { destinations, processors, sources },
      meta: { window, ...(configHash ? { config_hash: configHash } : {}) },
    };
  }

  /**
   * The collections (data streams or indices) each destination wrote documents to in the window,
   * with the documents that stayed in each, see `buildDestinationCollectionsQuery`. A destination
   * that wrote nothing, or a unit that has not reported yet, has an empty list. A failure throws as
   * a `UnitStatsError`.
   */
  async getDestinationCollections({
    unitId,
    destinationIds,
    window,
  }: {
    unitId: string;
    destinationIds: string[];
    window: StatsQueryBaseParams['window'];
  }): Promise<Record<string, DestinationCollection[]>> {
    const what = 'destination collections';
    const collections: Record<string, DestinationCollection[]> = Object.fromEntries(
      destinationIds.map((id) => [id, []])
    );
    if (destinationIds.length === 0) return collections;

    try {
      if (!(await this.doesUnitMetricsStreamExist())) return collections;

      const rowGroups = await Promise.all(
        chunk(destinationIds, MAX_STREAMS_UNIT_STATS_COMPONENTS).map((ids) =>
          this.runQuery(buildDestinationCollectionsQuery({ unitId, window, ids }))
        )
      );
      for (const rows of rowGroups) {
        if (rows.length >= ESQL_MAX_ROWS) {
          this.dependencies.logger.warn(
            `Unit stats ${what} for unit [${unitId}] reached the ${ESQL_MAX_ROWS} row limit, so some collections are missing`
          );
        }
        for (const {
          [STATS_COLUMN.id]: id,
          [STATS_COLUMN.collection]: name,
          [STATS_COLUMN.documents]: documents,
        } of rows) {
          if (
            typeof id === 'string' &&
            typeof name === 'string' &&
            typeof documents === 'number' &&
            Object.hasOwn(collections, id)
          ) {
            collections[id].push({ name, documents });
          }
        }
      }

      return collections;
    } catch (error) {
      const failure = toSearchError(error, what);
      this.logFailure(failure, { unitId, what });
      throw failure;
    }
  }

  /**
   * The failed rate of each destination split by cause, highest first, see
   * `buildDestinationFailureCausesQuery`. A destination with no failures, or a unit that has not
   * reported yet, has an empty list. A failure throws as a `UnitStatsError`.
   */
  async getDestinationFailureCauses({
    unitId,
    destinationIds,
    window,
  }: {
    unitId: string;
    destinationIds: string[];
    window: StatsQueryBaseParams['window'];
  }): Promise<Record<string, DestinationFailureCause[]>> {
    const what = 'destination failure causes';
    const causes: Record<string, DestinationFailureCause[]> = Object.fromEntries(
      destinationIds.map((id) => [id, []])
    );
    if (destinationIds.length === 0) return causes;

    try {
      if (!(await this.doesUnitMetricsStreamExist())) return causes;

      const rowGroups = await Promise.all(
        chunk(destinationIds, MAX_STREAMS_UNIT_STATS_COMPONENTS).map((ids) =>
          this.runQuery(buildDestinationFailureCausesQuery({ unitId, window, ids }))
        )
      );
      for (const row of rowGroups.flat()) {
        const id = stringOrNull(row[STATS_COLUMN.id]);
        const rate = numberOrNull(row[STATS_COLUMN.failedRate]);
        if (
          id === null ||
          rate === null ||
          rate <= 0 ||
          !Object.hasOwn(causes, id) ||
          causes[id].length >= MAX_FAILURE_BREAKDOWN_ENTRIES
        ) {
          continue;
        }
        const outcome = stringOrNull(row[STATS_COLUMN.outcome]);
        causes[id].push({
          collection: stringOrNull(row[STATS_COLUMN.collection]),
          reason: stringOrNull(row[STATS_COLUMN.reason]),
          status_code: numberOrNull(row[STATS_COLUMN.statusCode]),
          outcome,
          kept_in_failure_store: outcome === FAILURE_STORE_OUTCOME,
          rate: toItemRate(rate),
        });
      }

      return causes;
    } catch (error) {
      const failure = toSearchError(error, what);
      this.logFailure(failure, { unitId, what });
      throw failure;
    }
  }

  /**
   * Whether the unit is up, from its newest heartbeat and when the unit was first published, read relative
   * to now. A unit that has not reported yet has no stream, so it has no heartbeat and the query
   * is skipped. A failure throws as a `UnitStatsError`.
   */
  async getUnitLiveness({
    unitId,
    firstPublishedAt,
    now = new Date(),
  }: {
    unitId: string;
    firstPublishedAt: string | undefined;
    now?: Date;
  }): Promise<StreamsUnit.HealthResponse['liveness']> {
    const what = 'unit heartbeat';

    try {
      const lastSeen = (await this.doesUnitMetricsStreamExist())
        ? readHeartbeatLastSeen(await this.runQuery(buildUnitHeartbeatQuery({ unitId, now })))
        : null;

      return toUnitLiveness({ lastSeen, firstPublishedAt, now });
    } catch (error) {
      const failure = toSearchError(error, what);
      this.logFailure(failure, { unitId, what });
      throw failure;
    }
  }

  /** Every destination, processor and source in the unit, as long as one request can name them all. */
  private getAllUnitRefs(unit: StreamsUnit.Configuration): StreamsUnit.StatsComponentRef[] {
    const refs = [
      ...(unit.destinations ?? []).map(({ id }) => ({ kind: 'destination' as const, id })),
      ...(unit.processors ?? []).map(({ id }) => ({ kind: 'processor' as const, id })),
      ...(unit.sources ?? []).map(({ id }) => ({ kind: 'source' as const, id })),
    ];
    if (refs.length > MAX_STREAMS_UNIT_STATS_COMPONENTS) {
      throw new StatusError(
        `This unit has ${refs.length} components, and one request can name at most ${MAX_STREAMS_UNIT_STATS_COMPONENTS}. Pass "components" to choose which ones.`,
        400
      );
    }
    return refs;
  }

  /**
   * The stats of the components to query, by kind: one pair of queries per kind, all in parallel.
   * A kind with no components runs none. The probe gates them: with no stream there is nothing to
   * query, so the components keep their no data results. If the probe fails, no query runs and
   * each kind gets its error.
   */
  private async getComponentStats({
    baseParams,
    refs,
    bucketMs,
  }: {
    baseParams: StatsQueryBaseParams;
    refs: QueryComponentRef[];
    bucketMs: number;
  }) {
    const destinations = refs.flatMap((ref) => (ref.kind === 'destination' ? [ref] : []));
    const processors = refs.flatMap((ref) => (ref.kind === 'processor' ? [ref] : []));
    const sources = refs.flatMap((ref) => (ref.kind === 'source' ? [ref] : []));

    if (refs.length === 0) return [];

    try {
      if (!(await this.doesUnitMetricsStreamExist())) return [];
    } catch (error) {
      const what = 'stream probe';
      const failure = toSearchError(error, what);
      this.logFailure(failure, { unitId: baseParams.unitId, what });

      return [
        destinations.length > 0
          ? this.componentKindFailure({
              refs: destinations,
              failure,
              noData: () => noDestinationStats(bucketMs),
            })
          : undefined,
        processors.length > 0
          ? this.componentKindFailure({ refs: processors, failure, noData: noProcessorStats })
          : undefined,
        sources.length > 0
          ? this.componentKindFailure({ refs: sources, failure, noData: noSourceStats })
          : undefined,
      ];
    }

    return Promise.all([
      destinations.length > 0
        ? this.getDestinationStats({ baseParams, destinations, bucketMs })
        : undefined,
      processors.length > 0 ? this.getProcessorStats({ baseParams, processors }) : undefined,
      sources.length > 0 ? this.getSourceStats({ baseParams, sources, bucketMs }) : undefined,
    ]);
  }

  /**
   * False when the stream is missing, as it is until the unit reports its first metrics. ES|QL
   * reports a stream the user cannot read the same way, so that case is told apart with a
   * privilege check and fails as `forbidden`. Any other failure throws, so the caller can skip
   * the queries and report why.
   */
  private async doesUnitMetricsStreamExist(): Promise<boolean> {
    const { esClient } = this.dependencies;
    try {
      await esClient.esql.query(toEsqlRequest(buildStreamProbeQuery()), {
        requestTimeout: UNIT_STATS_REQUEST_TIMEOUT_MS,
      });
      return true;
    } catch (error) {
      if (!isEsqlUnknownIndexError(error)) throw error;

      const { has_all_requested: canRead } = await esClient.security.hasPrivileges({
        index: [{ names: [UNIT_METRICS_STREAM], privileges: ['read'] }],
      });
      if (!canRead) throw UnitStatsError.forbidden();

      return false;
    }
  }

  /** The rows of a query. */
  private async runQuery(query: ComposerQuery): Promise<EsqlRow[]> {
    const { esClient } = this.dependencies;
    const response = (await esClient.esql.query(
      { ...toEsqlRequest(query), allow_partial_results: false },
      { requestTimeout: UNIT_STATS_REQUEST_TIMEOUT_MS }
    )) as ESQLSearchResponse;

    return toRows(response);
  }

  /**
   * Logs a failed query. A query that fails or times out is not expected, so it is a `warn`. A
   * 403, 429 or 503 is an expected state of the cluster, so it stays at `debug`.
   */
  private logFailure(failure: UnitStatsError, { unitId, what }: { unitId: string; what: string }) {
    const { logger } = this.dependencies;
    const isUnexpected =
      failure.code === STATS_ERROR_CODE.error || failure.code === STATS_ERROR_CODE.timeout;
    const { cause } = failure;
    logger[isUnexpected ? 'warn' : 'debug'](
      `Unit stats ${what} failed for unit [${unitId}] (${failure.code}): ${
        cause instanceof Error ? cause.message : String(cause)
      }`
    );
  }

  private async getDestinationStats({
    baseParams,
    destinations,
    bucketMs,
  }: {
    baseParams: StatsQueryBaseParams;
    destinations: DestinationQueryRef[];
    bucketMs: number;
  }): Promise<KindOutcome<StreamsUnit.StatsDestinationResult>> {
    const what = 'destination stats';
    const ids = destinations.map(({ id }) => id);

    try {
      const [rateRows, sumsRows] = await Promise.all([
        this.runQuery(buildDestinationRateQuery({ ...baseParams, ids })),
        this.runQuery(buildDestinationSumsQuery({ ...baseParams, ids, bucketMs })),
      ]);
      const mapped = mapDestinationStatsRows({
        rows: joinDestinationRows({ rateRows, sumsRows }),
        bucketMs,
      });
      const results = Object.fromEntries(
        ids.map((id) => [id, Object.hasOwn(mapped, id) ? mapped[id] : noDestinationStats(bucketMs)])
      );

      // The failed rate of each parent result decides which destinations to ask about their auth
      // failures. A destination type whose queries fail is logged once, and its destinations keep
      // their other stats, with the error beside them and no failure rates. The delivery series is
      // for the destinations that ask for it, and does not depend on the rest, so it runs beside.
      const [authFailures, deliverySeries] = await Promise.all([
        getDestinationAuthFailures({
          runQuery: (query) => this.runQuery(query),
          baseParams,
          destinations,
          parentResults: results,
        }),
        getDestinationDeliverySeries({
          runQuery: (query) => this.runQuery(query),
          baseParams,
          destinations: destinations.filter(({ include }) => include?.delivery_series),
          bucketMs,
        }),
      ]);
      const { failures } = authFailures;
      const { series } = deliverySeries;
      const toGroupErrors = (
        groups: Array<{ types: string[]; ids: string[]; error: unknown }>,
        about: string
      ) =>
        groups.flatMap(({ types, ids: failedIds, error }) => {
          const failedWhat = `destination ${types.join(', ')} ${about}`;
          const failure = toSearchError(error, failedWhat);
          this.logFailure(failure, { unitId: baseParams.unitId, what: failedWhat });

          return failedIds.map((id) => [id, failure.toStatsError()] as const);
        });
      // A destination has one error, and the later entry wins, so the one about the failures comes
      // last: it is the one that hides rates.
      const failureErrors = Object.fromEntries([
        ...toGroupErrors(deliverySeries.failedGroups, 'delivery series'),
        ...toGroupErrors(authFailures.failedGroups, 'authentication and authorization'),
      ]);

      return {
        results: Object.fromEntries(
          destinations.map(({ id, type }) => {
            const withFailures = withAuthFailures(
              results[id],
              Object.hasOwn(failures, id) ? failures[id] : getNoAuthFailures(type)
            );

            return [
              id,
              {
                ...(Object.hasOwn(series, id)
                  ? withDeliverySeries(withFailures, series[id])
                  : withFailures),
                ...(Object.hasOwn(failureErrors, id) ? { error: failureErrors[id] } : {}),
              },
            ];
          })
        ),
      };
    } catch (error) {
      const failure = toSearchError(error, what);
      this.logFailure(failure, { unitId: baseParams.unitId, what });

      return this.componentKindFailure({
        refs: destinations,
        failure,
        noData: () => noDestinationStats(bucketMs),
      });
    }
  }

  private async getProcessorStats({
    baseParams,
    processors,
  }: {
    baseParams: StatsQueryBaseParams;
    processors: ProcessorQueryRef[];
  }): Promise<KindOutcome<StreamsUnit.StatsProcessorResult>> {
    const what = 'processor stats';
    const ids = processors.map(({ id }) => id);

    try {
      const rows = await this.runQuery(buildProcessorSumsQuery({ ...baseParams, ids }));
      // We expect this to be an unlikely state, but let's be aware of it: ES|QL cuts a result at
      // its row limit without saying so.
      if (rows.length >= ESQL_MAX_ROWS) {
        this.dependencies.logger.warn(
          `Unit stats ${what} for unit [${baseParams.unitId}] reached the ${ESQL_MAX_ROWS} row limit, so some instances are missing`
        );
      }

      const mapped = mapProcessorStatsRows({ rows });

      return {
        results: Object.fromEntries(
          ids.map((id) => [id, Object.hasOwn(mapped, id) ? mapped[id] : noProcessorStats()])
        ),
      };
    } catch (error) {
      const failure = toSearchError(error, what);
      this.logFailure(failure, { unitId: baseParams.unitId, what });

      return this.componentKindFailure({ refs: processors, failure, noData: noProcessorStats });
    }
  }

  /** A failed query keeps the others' results. A rate error wins over a series error. */
  private async getSourceStats({
    baseParams,
    sources,
    bucketMs,
  }: {
    baseParams: StatsQueryBaseParams;
    sources: SourceQueryRef[];
    bucketMs: number;
  }): Promise<KindOutcome<StreamsUnit.StatsSourceResult>> {
    const ids = sources.map(({ id }) => id);
    const seriesIds = sources.flatMap(({ id, include }) => (include?.requests_series ? [id] : []));

    const [accepted, requests, series] = await Promise.allSettled([
      this.runQuery(buildSourceRateQuery({ ...baseParams, ids })),
      this.runQuery(buildSourceRequestsQuery({ ...baseParams, ids })),
      seriesIds.length > 0
        ? this.runQuery(buildSourceRequestSeriesQuery({ ...baseParams, ids: seriesIds, bucketMs }))
        : Promise.resolve<EsqlRow[]>([]),
    ]);
    const acceptedFailure = this.toQueryFailure(accepted, 'source accepted rate', baseParams);
    const requestsFailure = this.toQueryFailure(requests, 'source requests', baseParams);
    const seriesFailure = this.toQueryFailure(series, 'source requests series', baseParams);

    if (acceptedFailure && requestsFailure) {
      return this.componentKindFailure({
        refs: sources,
        failure: mostActionableFailure([acceptedFailure, requestsFailure]),
        noData: noSourceStats,
      });
    }

    const acceptedById =
      accepted.status === 'fulfilled' ? mapSourceStatsRows({ rows: accepted.value }) : {};
    const requestsById =
      requests.status === 'fulfilled'
        ? mapSourceRequestRows({ rows: requests.value, windowEnd: baseParams.window.end })
        : {};
    const seriesById =
      series.status === 'fulfilled' ? mapSourceRequestSeries({ rows: series.value, bucketMs }) : {};
    const rateError = (acceptedFailure ?? requestsFailure)?.toStatsError();
    const seriesError = seriesFailure?.toStatsError();

    // An id is user-defined, so `constructor` must not be read from `Object.prototype`.
    return {
      results: Object.fromEntries(
        ids.map((id) => {
          const asksForSeries = seriesIds.includes(id);
          const sourceRequests = Object.hasOwn(requestsById, id)
            ? requestsById[id]
            : noSourceRequests();
          const result: StreamsUnit.StatsSourceResult = {
            ...(Object.hasOwn(acceptedById, id) ? acceptedById[id] : noSourceStats()),
            requests:
              asksForSeries && !seriesFailure
                ? {
                    ...sourceRequests,
                    series: Object.hasOwn(seriesById, id)
                      ? seriesById[id]
                      : noSourceRequestSeries(bucketMs),
                  }
                : sourceRequests,
          };
          const error = rateError ?? (asksForSeries ? seriesError : undefined);

          return [id, error ? { ...result, error } : result];
        })
      ),
    };
  }

  private toQueryFailure(
    outcome: PromiseSettledResult<unknown>,
    what: string,
    { unitId }: StatsQueryBaseParams
  ): UnitStatsError | undefined {
    if (outcome.status === 'fulfilled') return undefined;

    const failure = toSearchError(outcome.reason, what);
    this.logFailure(failure, { unitId, what });
    return failure;
  }

  /** The same error on every component of a kind, each with no data. */
  private componentKindFailure<TResult extends object>({
    refs,
    failure,
    noData,
  }: {
    refs: QueryComponentRef[];
    failure: UnitStatsError;
    noData: () => TResult;
  }): KindOutcome<TResult> {
    return {
      results: Object.fromEntries(
        refs.map(({ id }) => [id, { ...noData(), error: failure.toStatsError() }])
      ),
      error: failure,
    };
  }
}
