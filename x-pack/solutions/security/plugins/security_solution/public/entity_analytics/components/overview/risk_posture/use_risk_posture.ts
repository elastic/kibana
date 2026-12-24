/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { lastValueFrom } from 'rxjs';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useResolvedLatestEntitiesIndexName } from '../../../../common/hooks/use_resolved_latest_entities_index_name';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { useMissingRiskEnginePrivileges } from '../../../hooks/use_missing_risk_engine_privileges';
import { isMissingIndexError } from '../../home/is_missing_index_error';
import { QUERY_CACHE_OPTIONS } from '../../home/queries/query_cache';
import {
  isQueryTimeout,
  retryUnlessTimedOut,
  runWithQueryTimeout,
} from '../../home/queries/query_timeout';
import { runEsqlQuery } from '../../home/queries/run_esql_query';
import type { TimeRange } from '../../home/queries/time_range';
import {
  buildCurrentRiskLevelCountsRequest,
  parseCurrentRiskLevelCounts,
} from './queries/risk_posture_current_counts_query';
import type { CurrentRiskLevelCounts } from './queries/risk_posture_current_counts_query';
import {
  buildEmptyPostureSeries,
  buildRiskPostureSeriesQuery,
  readPostureSeries,
} from './queries/risk_posture_series_query';
import type { LevelCounts, PosturePoint, PostureSeriesPoint } from './risk_posture_types';

const HOUR_MS = 60 * 60 * 1000;

export type RiskPostureSeries =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'timed_out' }
  | { status: 'ready'; points: PosturePoint[] };

export type RiskPostureCounts =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'failed' }
  | ({ status: 'ready' } & CurrentRiskLevelCounts);

/**
 * The data of the risk posture section: the current count of each level (entity store), and the
 * count of each level over the range (risk score history). Each part has its own state, so one
 * failing does not blank the others.
 */
export const useRiskPosture = (timeRange: TimeRange) => {
  const spaceId = useSpaceId();
  const { data } = useKibana().services;
  const privileges = useMissingRiskEnginePrivileges({ readonly: true });
  const canRead = !privileges.isLoading && privileges.hasAllRequiredPrivileges;
  const indexQuery = useResolvedLatestEntitiesIndexName(spaceId);
  const indexName = indexQuery.data?.indexName ?? undefined;
  const isStoreUnavailable = indexQuery.data?.indexName === null;

  // 1. Count the entities at each risk level from the entity store
  const countsQuery = useQuery<CurrentRiskLevelCounts, Error>(
    ['riskPostureCurrentCounts', spaceId],
    async () => {
      const { rawResponse } = await lastValueFrom(
        data.search.search({ params: buildCurrentRiskLevelCountsRequest(spaceId as string) })
      );
      return parseCurrentRiskLevelCounts(
        rawResponse.aggregations as Parameters<typeof parseCurrentRiskLevelCounts>[0]
      );
    },
    { enabled: canRead && Boolean(spaceId) && !isStoreUnavailable, refetchOnWindowFocus: false }
  );

  // 2. Get the entities risk score over the time range
  const seriesEsql = useMemo(
    () =>
      spaceId && indexName ? buildRiskPostureSeriesQuery(spaceId, indexName, timeRange) : null,
    [spaceId, indexName, timeRange]
  );
  const seriesQuery = useQuery<PostureSeriesPoint[], Error>(
    ['riskPostureSeries', seriesEsql],
    ({ signal }) =>
      runWithQueryTimeout(signal, async (tileSignal) => {
        try {
          return readPostureSeries(
            await runEsqlQuery(
              data.search,
              seriesEsql as string,
              'risk_posture_series',
              tileSignal
            ),
            timeRange
          );
        } catch (error) {
          // No risk score index yet: the engine never ran, so there is no history, only gaps.
          if (isMissingIndexError(error)) return buildEmptyPostureSeries(timeRange);
          throw error;
        }
      }),
    {
      enabled: canRead && Boolean(seriesEsql),
      keepPreviousData: true,
      ...QUERY_CACHE_OPTIONS,
      refetchOnWindowFocus: false,
      retry: retryUnlessTimedOut,
    }
  );

  const counts = ((): RiskPostureCounts => {
    if (isStoreUnavailable) return { status: 'unavailable' };
    if (countsQuery.isError) return { status: 'failed' };
    return countsQuery.data ? { status: 'ready', ...countsQuery.data } : { status: 'loading' };
  })();

  const series = useMemo((): RiskPostureSeries => {
    if (indexQuery.isError) return { status: 'failed' };
    if (seriesQuery.isError)
      return { status: isQueryTimeout(seriesQuery.error) ? 'timed_out' : 'failed' };
    // While the series runs for a new range, `keepPreviousData` still holds the old range's answer.
    if (!seriesQuery.data || seriesQuery.isPreviousData) return { status: 'loading' };
    return {
      status: 'ready',
      points: buildPosturePoints(
        seriesQuery.data,
        countsQuery.data?.levels,
        seriesQuery.dataUpdatedAt
      ),
    };
  }, [
    indexQuery.isError,
    seriesQuery.isError,
    seriesQuery.error,
    seriesQuery.data,
    seriesQuery.isPreviousData,
    seriesQuery.dataUpdatedAt,
    countsQuery.data?.levels,
  ]);

  return {
    privileges,
    canRead,
    counts,
    series,
  };
};

/**
 * Turns the series into chart points. The newest point is the live count from the entity store,
 * which sees entities that have no risk doc in the last two hours, so the line ends on the number
 * shown next to it. Without it (the count failed) the history's own newest point is kept.
 */
const buildPosturePoints = (
  series: readonly PostureSeriesPoint[],
  liveCounts: LevelCounts | undefined,
  now: number
): PosturePoint[] =>
  series.map(({ hoursBack, counts, scored }) => ({
    x: now - hoursBack * HOUR_MS,
    counts: hoursBack === 0 ? (liveCounts ?? counts) : counts,
    scored,
  }));
