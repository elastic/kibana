/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SERVICE_NAME } from '@kbn/apm-types';
import { withSpan } from '@kbn/apm-utils';
import type { estypes } from '@elastic/elasticsearch';
import { termsQuery } from '@kbn/es-query';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { crashFreeShareOf } from '../../../../common/mobile/crash_rate';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../../common/mobile/fields';
import { experienceCountsOf, experienceScore } from '../../../../common/experience_score';
import { runEsql } from '../../../lib/esql';
import {
  mobileSummariesScopeQuery,
  previousPeriodInSummaries,
  canScoreMobileRange,
  type MobileSummaryIndices,
} from '../../../lib/mobile/summary_queries';
import { toEnvironments } from '../../../lib/mobile/rows';
import type { EnvironmentRow } from '../../../lib/mobile/rows';
import { MOBILE_SEARCH_SPAN_NAME } from '../constants';
import type { SourceApplications } from '../types';
import {
  applicationsQuery,
  environmentsQuery,
  latestReleasesQuery,
  previousApplicationsCrashQuery,
} from './queries';
import { toApplication } from './to_application';
import type { MobileApplicationRow } from './to_application';

const DAY_MS = 24 * 60 * 60 * 1000;

interface LatestReleaseRow {
  [MOBILE_FIELDS.serviceName]: string;
  [RESULT_COLUMNS.latestRelease]: string | null;
}

interface PreviousCrashRow {
  [MOBILE_FIELDS.serviceName]: string;
  [RESULT_COLUMNS.sessions]?: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
  [RESULT_COLUMNS.frustratedSessions]?: number;
  [RESULT_COLUMNS.toleratingSessions]?: number;
}

export interface GetMobileApplicationsParams {
  esClient: TracedElasticsearchClient;
  /** The mobile summaries the list reads, remote clusters' included. */
  indices: MobileSummaryIndices;
  start: number;
  end: number;
  /** Only this environment's data when set. */
  environment?: string;
  /** Where the mobile summaries hold every session from for a comparison; null without one. */
  summariesFrom: number | null;
  /** Where they start for a score (`MobileSummariesCoverage.scoredFrom`); null when unknown. */
  scoredFrom: number | null;
}

const searchMobileApplications = async ({
  esClient,
  indices,
  start,
  end,
  environment,
  summariesFrom,
  scoredFrom,
}: GetMobileApplicationsParams): Promise<SourceApplications> => {
  const scope = { start, end, overlap: true };
  const [applicationRows, environmentRows] = await Promise.all([
    runEsql<MobileApplicationRow>(
      esClient,
      'get_mobile_applications',
      applicationsQuery(indices),
      mobileSummariesScopeQuery({ ...scope, environment })
    ),
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_environments',
      environmentsQuery(indices),
      mobileSummariesScopeQuery(scope)
    ),
  ]);

  // Only for the listed applications, so each gets its latest release and previous crash-free share
  // whatever the cap; the latest release is that of the last 24 hours of the range.
  const serviceNames = applicationRows.map((row) => row[MOBILE_FIELDS.serviceName]);
  const previous = previousPeriodInSummaries(start, end, summariesFrom);
  const serviceTerms = termsQuery(SERVICE_NAME, serviceNames);
  const withServices = (query: estypes.QueryDslQueryContainer): estypes.QueryDslQueryContainer => ({
    bool: { filter: [query, ...serviceTerms] },
  });
  const [releaseRows, previousRows] =
    serviceNames.length > 0
      ? await Promise.all([
          runEsql<LatestReleaseRow>(
            esClient,
            'get_mobile_latest_releases',
            latestReleasesQuery(indices),
            withServices(
              mobileSummariesScopeQuery({
                start: Math.max(start, end - DAY_MS),
                end,
                overlap: true,
                environment,
              })
            )
          ),
          previous
            ? runEsql<PreviousCrashRow>(
                esClient,
                'get_mobile_applications_previous_crashes',
                previousApplicationsCrashQuery(indices),
                withServices(mobileSummariesScopeQuery({ ...previous, overlap: true, environment }))
              )
            : Promise.resolve([]),
        ])
      : [[], []];
  const latestByApplication = new Map(
    releaseRows.map((row) => [
      row[MOBILE_FIELDS.serviceName],
      row[RESULT_COLUMNS.latestRelease] ?? null,
    ])
  );
  const previousCrashFreeByApplication = new Map(
    previousRows.map((row) => [
      row[MOBILE_FIELDS.serviceName],
      crashFreeShareOf(row[RESULT_COLUMNS.sessions] ?? 0, row[RESULT_COLUMNS.crashedSessions] ?? 0),
    ])
  );

  const previousExperienceByApplication = new Map(
    previousRows.map((row) => [
      row[MOBILE_FIELDS.serviceName],
      experienceScore(
        experienceCountsOf(
          row[RESULT_COLUMNS.sessions] ?? 0,
          row[RESULT_COLUMNS.frustratedSessions] ?? 0,
          row[RESULT_COLUMNS.toleratingSessions] ?? 0
        )
      ),
    ])
  );

  const scored = canScoreMobileRange(start, scoredFrom);
  return {
    applications: applicationRows.map((row) => {
      const serviceName = row[MOBILE_FIELDS.serviceName];
      return toApplication(
        row,
        latestByApplication.get(serviceName) ?? null,
        previousCrashFreeByApplication.get(serviceName) ?? null,
        previousExperienceByApplication.get(serviceName) ?? null,
        scored
      );
    }),
    environments: toEnvironments(environmentRows),
  };
};

/** The mobile applications with their metrics, read from the mobile session summaries. */
export const getMobileApplications = (
  params: GetMobileApplicationsParams
): Promise<SourceApplications> =>
  withSpan(MOBILE_SEARCH_SPAN_NAME, () => searchMobileApplications(params));
