/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { bucketKeys } from '../../../lib/helpers/aggregations';
import { withNotDefined } from '../../../lib/helpers/environment';
import { toTimeSeries } from '../../../lib/helpers/time_series';
import type { ApdexThresholdResolver } from '../../../lib/apdex/apdex_thresholds';
import type { ExperienceAggregation } from '../../../lib/helpers/experience_rating';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import { canScoreSessions } from '../../overview/otel/summary_filters';
import {
  SAVED_EXPERIENCE_SEARCH_SPAN_NAME,
  SESSIONS_SEARCH_SPAN_NAME,
  SESSIONS_VITALS_SEARCH_SPAN_NAME,
} from '../constants';
import type { WebSourceApplications } from '../types';
import {
  savedExperienceSearch,
  sessionsSearch,
  sessionsVitalsSearch,
  type SearchParams,
} from './sessions_search_requests';
import type {
  SavedExperienceAggregations,
  SessionsAggregations,
  SessionsVitalsAggregations,
  SessionsVitalsBucket,
} from './sessions_search_responses';
import { toSessionsApplication, toSessionsTimeSeries } from './sessions_to_application';

/** The ratings at their own T of the listed applications with a saved one, by service name. */
const getSavedRatings = async (
  tracedEsClient: TracedElasticsearchClient,
  searchParams: SearchParams,
  { savedThresholds }: ApdexThresholdResolver
): Promise<ReadonlyMap<string, ExperienceAggregation>> => {
  if (savedThresholds.size === 0) {
    return new Map();
  }
  const { aggregations } = await tracedEsClient.search(
    SAVED_EXPERIENCE_SEARCH_SPAN_NAME,
    savedExperienceSearch(searchParams, savedThresholds)
  );
  const saved = aggregations as unknown as SavedExperienceAggregations | undefined;
  // Each application is in the aggregation of its own T only.
  return new Map(
    Object.values(saved ?? {}).flatMap(
      (aggregation) =>
        aggregation?.buckets.map(({ key, experience }) => [key, experience] as const) ?? []
    )
  );
};

/**
 * EDOT Browser applications and their metrics from the sessions index, in two searches at once:
 * the metrics, and the p75 of the vitals. They read what the current user can read there:
 * Elasticsearch skips an index of the pattern they can't read, so the route checks that access
 * separately. The Session Apdex follows the scores' rule (`canScoreSessions`): without
 * summaries from the start of the range, every row has none. Otherwise the saved thresholds of the
 * listed applications are read, and those with their own T are rated at it in a third search. The
 * reach is read alongside the searches, so its promise is awaited after they start.
 */
export const getSessionsApplications = async ({
  tracedEsClient,
  summaries,
  getApdexThresholds,
  ...searchParams
}: SearchParams & {
  /** Searches as the current user and cancels with the HTTP request. */
  tracedEsClient: TracedElasticsearchClient;
  /** How far the session summaries reach (`getSummariesReach`); `null` rates no sessions. */
  summaries: Promise<SummariesReach | null>;
  /** The saved Apdex thresholds of the applications (`getApdexThresholds`). */
  getApdexThresholds: (serviceNames: readonly string[]) => Promise<ApdexThresholdResolver>;
}): Promise<WebSourceApplications> => {
  const [response, vitalsResponse, reach] = await Promise.all([
    tracedEsClient.search(SESSIONS_SEARCH_SPAN_NAME, sessionsSearch(searchParams)),
    tracedEsClient.search(SESSIONS_VITALS_SEARCH_SPAN_NAME, sessionsVitalsSearch(searchParams)),
    summaries,
  ]);
  const aggregations = response.aggregations as unknown as SessionsAggregations | undefined;
  const vitalsAggregations = vitalsResponse.aggregations as unknown as
    | SessionsVitalsAggregations
    | undefined;
  const p75sByApplication = new Map<string, SessionsVitalsBucket>(
    (vitalsAggregations?.applications.buckets ?? []).map((bucket) => [bucket.key, bucket])
  );
  const buckets = aggregations?.inEnvironment.applications.buckets ?? [];

  const apdexThresholdOf = canScoreSessions(searchParams.start, reach)
    ? await getApdexThresholds(buckets.map(({ key }) => key))
    : undefined;
  const savedRatings = apdexThresholdOf
    ? await getSavedRatings(tracedEsClient, searchParams, apdexThresholdOf)
    : undefined;
  return {
    applications: buckets.map((bucket) =>
      toSessionsApplication(
        bucket,
        p75sByApplication.get(bucket.key),
        apdexThresholdOf
          ? { threshold: apdexThresholdOf(bucket.key), savedRatings: savedRatings?.get(bucket.key) }
          : null
      )
    ),
    environments: withNotDefined(
      bucketKeys(aggregations?.environments),
      aggregations?.environmentNotDefined.doc_count ?? 0
    ),
    pageLoadsOverTime: toSessionsTimeSeries(aggregations?.inEnvironment),
    sessionsOverTime: toTimeSeries(aggregations?.inEnvironment.startedInRange.pageLoadsOverTime),
  };
};
