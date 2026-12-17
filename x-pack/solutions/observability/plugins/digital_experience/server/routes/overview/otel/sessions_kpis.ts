/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { isResponseError } from '@kbn/es-errors';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { DEFAULT_APDEX_THRESHOLD_MS } from '../../../../common/apdex';
import { NO_EXPERIENCE_COUNTS, type ExperienceCounts } from '../../../../common/experience_score';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import type { OverviewPercentile } from '../../../../common/overview_filters';
import { runEsql } from '../../../lib/esql';
import {
  toExperienceCounts,
  webExperienceAggregation,
  type ExperienceAggregation,
} from '../../../lib/helpers/experience_rating';
import { otelSearchDefaults } from '../../../lib/otel/queries';
import {
  crossingEdgesCondition,
  withinEdgeShare,
  type EdgeCount,
} from '../../../services/sessions/summaries_cover';
import { OVERVIEW_SESSIONS_APDEX_SPAN_NAME, OVERVIEW_SESSIONS_KPIS_SPAN_NAME } from '../constants';
import type { KpiCounts } from './kpis_query';
import { summariesScopeQuery, type SummariesScope } from './summary_filters';

export interface SessionsKpisParams extends SummariesScope {
  /** The percentile of the load time. */
  percentile: OverviewPercentile;
  /** The index expressions the summaries are read from. */
  indices: DigitalExperienceIndices;
  /** The application's Apdex target T in milliseconds; the default when left out. */
  thresholdMs?: number;
}

/** The counts each sampled session scales up, by the summary field they add up. */
const COUNT_FIELDS = [
  ['page_loads', 'page_load_count'],
  ['js_errors', 'js_error_count'],
  ['http_requests', 'http_request_count'],
  ['failed_http_requests', 'http_failed_request_count'],
] as const;

/** The counts of the recorded samples, which the timings average or take a percentile over. */
const SAMPLE_FIELDS = [
  ['load_time_samples', 'load_time.count'],
  ['timed_http_requests', 'http_request_duration.count'],
] as const;

/** The columns the bound compares, and the `crossing_` column of each. */
const BOUNDED_COLUMNS = [
  'sessions',
  ...COUNT_FIELDS.map(([name]) => name),
  ...SAMPLE_FIELDS.map(([name]) => name),
] as const;

type BoundedColumn = (typeof BOUNDED_COLUMNS)[number];

/** The columns of `sessionsKpisQuery`'s row. */
type SessionsKpisEsqlRow = Record<BoundedColumn | `crossing_${BoundedColumn}`, number | null> & {
  recorded_sessions: number;
  sessions_with_errors: number | null;
  load_time: number | null;
  request_duration_ms: number | null;
};

const COLUMN_SEPARATOR = ',\n       ';

/**
 * The KPIs the session summaries hold, of the sessions that overlap the period (the request's
 * `filter`, `summariesScopeQuery`), as the Applications list reads them: a session counts with all
 * its events, also those outside the period. Each counts as the `1 / session.sampling_rate`
 * sessions it stands for, as the events' counts are scaled; the timings are of the recorded
 * sessions as they are. The load time merges the sessions' histograms, cast to `tdigest` for
 * ES|QL's `PERCENTILE`. The `crossing_` columns are what the sessions crossing the period's edges
 * hold, which bounds what the summaries count beyond the events.
 */
export const sessionsKpisQuery = ({
  start,
  end,
  percentile,
  indices,
}: Pick<SessionsKpisParams, 'start' | 'end' | 'percentile' | 'indices'>): ComposerQuery => {
  const counts = (where = '') =>
    COUNT_FIELDS.map(
      ([name, field]) => `${where ? 'crossing_' : ''}${name} = SUM(${field} * weight)${where}`
    );
  const samples = (where = '') =>
    SAMPLE_FIELDS.map(
      ([name, field]) => `${where ? 'crossing_' : ''}${name} = SUM(${field})${where}`
    );
  const crossing = ' WHERE is_crossing';
  return esql(
    [
      `FROM ${indices.browserSessions}`,
      `| EVAL weight = 1 / TO_DOUBLE(session.sampling_rate),
       has_error = js_error_count >= 1 OR http_failed_request_count >= 1,
       is_crossing = ${crossingEdgesCondition(start, end)}`,
      `| STATS ${[
        'recorded_sessions = COUNT(*)',
        'sessions = SUM(weight)',
        'sessions_with_errors = SUM(weight) WHERE has_error',
        ...counts(),
        ...samples(),
        `load_time = PERCENTILE(load_time.histogram::tdigest, ${percentile})`,
        'request_duration_ms = SUM(http_request_duration.sum_ms)',
        `crossing_sessions = SUM(weight)${crossing}`,
        ...counts(crossing),
        ...samples(crossing),
      ].join(COLUMN_SEPARATOR)}`,
    ].join('\n')
  );
};

/**
 * The search for the sessions that overlap the period by rating, with T. Each session counts once:
 * sessions' sampling does not weigh them, as the score is a ratio of samples from the same sessions.
 */
export const sessionsScoresSearch = ({
  indices,
  thresholdMs,
  ...scope
}: Pick<SessionsKpisParams, 'indices'> & SummariesScope & { thresholdMs: number }) => ({
  ...otelSearchDefaults(indices.browserSessions),
  query: summariesScopeQuery(scope),
  aggs: {
    experience: webExperienceAggregation(thresholdMs),
  },
});

interface SessionScores {
  experience: ExperienceCounts;
}

/** The score counts of the period from the session summaries; `undefined` when they can't be read. */
const getSessionPeriodScores = async (
  esClient: TracedElasticsearchClient,
  params: SessionsKpisParams
): Promise<SessionScores | undefined> => {
  const { thresholdMs = DEFAULT_APDEX_THRESHOLD_MS, ...scope } = params;
  try {
    const { aggregations } = await esClient.search(
      OVERVIEW_SESSIONS_APDEX_SPAN_NAME,
      sessionsScoresSearch({ ...scope, thresholdMs })
    );
    return {
      // `@kbn/es-types` infers a keyed `filters` aggregation's buckets as an array.
      experience: toExperienceCounts(
        aggregations?.experience as unknown as ExperienceAggregation | undefined
      ),
    };
  } catch (error) {
    // The KPI route asks for the Overview's privileges, not the read of the summaries.
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};

/** The KPIs of one period from the session summaries. */
export interface SessionsKpisRow {
  /** Every count, scaled up as the events' are. */
  counts: KpiCounts;
  /** The sessions by rating, as recorded. */
  experience: ExperienceCounts;
  load_time: number | null;
  load_time_samples: number;
  /** The average duration of the HTTP requests that report one, `null` without any. */
  request_latency_ms: number | null;
  /** The summaries the period has, as recorded. */
  recorded_sessions: number;
  /** The sessions and each count, and what the sessions crossing the period's edges hold of them. */
  edge_counts: EdgeCount[];
}

const toRow = (
  row: SessionsKpisEsqlRow | undefined,
  { experience }: SessionScores
): SessionsKpisRow => {
  const countOf = (value: number | null | undefined) => Math.round(value ?? 0);
  const timedHttpRequests = row?.timed_http_requests ?? 0;
  return {
    counts: {
      sessions: countOf(row?.sessions),
      sessions_with_errors: countOf(row?.sessions_with_errors),
      page_loads: countOf(row?.page_loads),
      js_errors: countOf(row?.js_errors),
      http_requests: countOf(row?.http_requests),
      failed_http_requests: countOf(row?.failed_http_requests),
    },
    experience,
    load_time: row?.load_time ?? null,
    load_time_samples: row?.load_time_samples ?? 0,
    request_latency_ms:
      timedHttpRequests > 0 ? (row?.request_duration_ms ?? 0) / timedHttpRequests : null,
    recorded_sessions: row?.recorded_sessions ?? 0,
    edge_counts: BOUNDED_COLUMNS.map((column) => ({
      total: row?.[column] ?? 0,
      crossing: row?.[`crossing_${column}`] ?? 0,
    })),
  };
};

const NO_SCORES: SessionScores = {
  experience: NO_EXPERIENCE_COUNTS,
};

/**
 * A covered period with zero sessions is distinct from an unavailable or inaccurate period. Without
 * `withScores`, as for a caller that shows no score, the scores search is skipped and its counts are 0.
 */
export const getSessionPeriodKpis = async (
  esClient: TracedElasticsearchClient,
  params: SessionsKpisParams,
  { withScores = true }: { withScores?: boolean } = {}
): Promise<SessionsKpisRow | undefined> => {
  try {
    const [[row], scores] = await Promise.all([
      runEsql<SessionsKpisEsqlRow>(
        esClient,
        OVERVIEW_SESSIONS_KPIS_SPAN_NAME,
        sessionsKpisQuery(params),
        summariesScopeQuery(params)
      ),
      withScores ? getSessionPeriodScores(esClient, params) : NO_SCORES,
    ]);
    if (row?.recorded_sessions == null || !scores) {
      return undefined;
    }
    const result = toRow(row, scores);
    return withinEdgeShare(result.edge_counts) ? result : undefined;
  } catch (error) {
    // The KPI route asks for the Overview's privileges, not the read of the summaries.
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};

/** A null previous period means missing history, not a measured zero. */
export const getSessionsKpis = async (
  esClient: TracedElasticsearchClient,
  params: SessionsKpisParams,
  previousPeriod: Pick<SessionsKpisParams, 'start' | 'end'> | null
): Promise<{ current: SessionsKpisRow; previous: SessionsKpisRow | null } | undefined> => {
  const [current, previous] = await Promise.all([
    getSessionPeriodKpis(esClient, params),
    previousPeriod ? getSessionPeriodKpis(esClient, { ...params, ...previousPeriod }) : null,
  ]);
  if (
    !current ||
    previous === undefined ||
    (!current.recorded_sessions && !previous?.recorded_sessions)
  ) {
    return undefined;
  }
  return { current, previous };
};
