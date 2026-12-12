/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { withSpan } from '@kbn/apm-utils';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { CORE_WEB_VITALS, type CoreWebVital } from '../../../../common/core_web_vitals';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import type { WebVitals } from '../../../../common/types/applications';
import { toSummedVitalAggregation, toWebVitals } from '../../../lib/helpers/web_vitals';
import {
  crossingEdgesCondition,
  withinEdgeShare,
} from '../../../services/sessions/summaries_cover';
import { OVERVIEW_SESSIONS_WEB_VITALS_SPAN_NAME } from '../constants';
import { summariesScopeQuery, type SummariesScope } from './summary_filters';

export type SessionsWebVitalsParams = SummariesScope & {
  /** The index expressions the summaries are read from. */
  indices: DigitalExperienceIndices;
};

/** The columns of one vital in `sessionsWebVitalsQuery`'s row. */
type VitalColumn = 'samples' | 'good' | 'needs_improvement' | 'p75' | 'crossing_samples';

type SessionsWebVitalsRow = Record<`${CoreWebVital}_${VitalColumn}`, number | null> & {
  recorded_sessions: number;
};

/**
 * The web vitals of the sessions that overlap the period (the request's `filter`,
 * `summariesScopeQuery`), from their summaries: a session counts with all its samples, as in the
 * KPI row. The ratings add up the samples of every session, and the p75 merges their histograms,
 * cast to `tdigest` for ES|QL's `PERCENTILE`, into one distribution, which their own p75s can't
 * give. The `crossing_samples` of a vital are those of the sessions crossing the period's edges,
 * which bound those the summaries have beyond the events.
 */
export const sessionsWebVitalsQuery = ({
  start,
  end,
  indices,
}: Pick<SessionsWebVitalsParams, 'start' | 'end' | 'indices'>) =>
  [
    `FROM ${indices.browserSessions}`,
    `| EVAL is_crossing = ${crossingEdgesCondition(start, end)}`,
    `| STATS ${[
      'recorded_sessions = COUNT(*)',
      ...CORE_WEB_VITALS.flatMap((vital) => [
        `${vital}_samples = SUM(web_vital_samples.${vital}.count)`,
        `${vital}_good = SUM(web_vital_samples.${vital}.good)`,
        `${vital}_needs_improvement = SUM(web_vital_samples.${vital}.needs_improvement)`,
        `${vital}_p75 = PERCENTILE(web_vital_histograms.${vital}::tdigest, 75)`,
        `${vital}_crossing_samples = SUM(web_vital_samples.${vital}.count) WHERE is_crossing`,
      ]),
    ].join(',\n       ')}`,
  ].join('\n');

const valueOf = (value: number | null | undefined): number => value ?? 0;

const toSessionsWebVitals = (row: SessionsWebVitalsRow): WebVitals => {
  const vitalOf = (vital: CoreWebVital) => {
    const p75 = row[`${vital}_p75`];
    return toSummedVitalAggregation(
      {
        samples: { value: valueOf(row[`${vital}_samples`]) },
        good: { value: valueOf(row[`${vital}_good`]) },
        needsImprovement: { value: valueOf(row[`${vital}_needs_improvement`]) },
      },
      { values: p75 === null ? [] : [{ key: 75, value: p75 }] }
    );
  };
  return toWebVitals({
    lcp: vitalOf('lcp'),
    inp: vitalOf('inp'),
    cls: vitalOf('cls'),
    fcp: vitalOf('fcp'),
    ttfb: vitalOf('ttfb'),
  });
};

const isWithinEdgeShare = (row: SessionsWebVitalsRow): boolean =>
  withinEdgeShare(
    CORE_WEB_VITALS.map((vital) => ({
      total: valueOf(row[`${vital}_samples`]),
      crossing: valueOf(row[`${vital}_crossing_samples`]),
    }))
  );

/** The one row of the query's columns and values. */
const firstRow = ({ columns, values }: estypes.EsqlEsqlResult): SessionsWebVitalsRow | undefined =>
  values[0]
    ? (Object.fromEntries(
        columns.map(({ name }, index) => [name, values[0][index]])
      ) as SessionsWebVitalsRow)
    : undefined;

/**
 * The web vitals of the period from the session summaries, or `undefined` when they can't answer:
 * the user can't read them, the period has no session, as when sessions are not enabled (yet), or
 * the sessions crossing its edges hold too many of a vital's samples (`withinEdgeShare`), and the
 * events have to.
 */
export const getSessionsWebVitals = (
  esClient: ElasticsearchClient,
  params: SessionsWebVitalsParams,
  signal?: AbortSignal
): Promise<WebVitals | undefined> =>
  withSpan(OVERVIEW_SESSIONS_WEB_VITALS_SPAN_NAME, async () => {
    try {
      const row = firstRow(
        await esClient.esql.query(
          {
            query: sessionsWebVitalsQuery(params),
            filter: summariesScopeQuery(params),
            allow_partial_results: false,
          },
          { signal }
        )
      );
      return row && row.recorded_sessions > 0 && isWithinEdgeShare(row)
        ? toSessionsWebVitals(row)
        : undefined;
    } catch (error) {
      // The Overview route asks for the Overview's privileges, not the read of the summaries.
      if (isResponseError(error) && error.statusCode === 403) {
        return undefined;
      }
      throw error;
    }
  });
