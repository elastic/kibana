/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SERVICE_NAME } from '@kbn/apm-types';
import { withSpan } from '@kbn/apm-utils';
import { termsQuery } from '@kbn/es-query';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import { crashFreeShareOf } from '../../../../common/mobile/crash_rate';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../../common/mobile/fields';
import { getPreviousPeriod } from '../../../../common/mobile/kpis';
import { mobileTimeFilter, runEsql } from '../../../lib/esql';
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
}

export interface GetMobileApplicationsParams {
  esClient: TracedElasticsearchClient;
  start: number;
  end: number;
  /** Only this environment's data when set. */
  environment?: string;
  /** The index expressions the documents are read from. */
  indices: DigitalExperienceIndices;
}

const searchMobileApplications = async ({
  esClient,
  start,
  end,
  environment,
  indices,
}: GetMobileApplicationsParams): Promise<SourceApplications> => {
  const [applicationRows, environmentRows] = await Promise.all([
    runEsql<MobileApplicationRow>(
      esClient,
      'get_mobile_applications',
      applicationsQuery({ start, end }, indices),
      mobileTimeFilter(start, end, environment)
    ),
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_environments',
      environmentsQuery({ start, end }, indices),
      mobileTimeFilter(start, end, undefined)
    ),
  ]);

  // Only for the listed applications, so each gets its latest release and previous crash-free share
  // whatever the cap; the latest release is that of the last 24 hours of the range.
  const serviceNames = applicationRows.map((row) => row[MOBILE_FIELDS.serviceName]);
  const previous = getPreviousPeriod(start, end);
  const serviceTerms = termsQuery(SERVICE_NAME, serviceNames);
  const latestReleaseRange = { start: Math.max(start, end - DAY_MS), end };
  const [releaseRows, previousRows] =
    serviceNames.length > 0
      ? await Promise.all([
          runEsql<LatestReleaseRow>(
            esClient,
            'get_mobile_latest_releases',
            latestReleasesQuery(latestReleaseRange, indices),
            {
              bool: {
                filter: [
                  mobileTimeFilter(latestReleaseRange.start, latestReleaseRange.end, environment),
                  ...serviceTerms,
                ],
              },
            }
          ),
          runEsql<PreviousCrashRow>(
            esClient,
            'get_mobile_applications_previous_crashes',
            previousApplicationsCrashQuery(previous, indices),
            {
              bool: {
                filter: [
                  mobileTimeFilter(previous.start, previous.end, environment),
                  ...serviceTerms,
                ],
              },
            }
          ),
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

  return {
    applications: applicationRows.map((row) => {
      const serviceName = row[MOBILE_FIELDS.serviceName];
      return toApplication(
        row,
        latestByApplication.get(serviceName) ?? null,
        previousCrashFreeByApplication.get(serviceName) ?? null
      );
    }),
    environments: toEnvironments(environmentRows),
  };
};

/** EDOT Android and iOS applications (`telemetry.sdk.name` `android` or `iOS`) with their metrics. */
export const getMobileApplications = (
  params: GetMobileApplicationsParams
): Promise<SourceApplications> =>
  withSpan(MOBILE_SEARCH_SPAN_NAME, () => searchMobileApplications(params));
