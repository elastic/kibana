/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../../common/mobile/fields';
import {
  MOBILE_SUMMARY_STATS,
  mobileEnvironmentsQuery,
  mobileLatestReleasesQuery,
  mobileSessionSummaries,
  type MobileSummaryIndices,
} from '../../../lib/mobile/summary_queries';
import { MAX_APPLICATIONS_PER_SOURCE } from '../constants';

const col = (name: keyof typeof RESULT_COLUMNS): string => RESULT_COLUMNS[name];

const namedSessionSummaries = (indices: MobileSummaryIndices): ComposerQuery =>
  mobileSessionSummaries(indices).pipe(`WHERE ${MOBILE_FIELDS.serviceName} IS NOT NULL`);

/**
 * Sessions, users, exceptions, crashed sessions and last seen per application, with the platforms
 * and environments it reported on, most sessions first. Summaries without a service name name no
 * application, so they're left out.
 */
export const applicationsQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  namedSessionSummaries(indices)
    .pipe(
      `STATS ${[
        MOBILE_SUMMARY_STATS.sessions,
        MOBILE_SUMMARY_STATS.users,
        MOBILE_SUMMARY_STATS.exceptions,
        MOBILE_SUMMARY_STATS.crashedSessions,
        MOBILE_SUMMARY_STATS.frustratedSessions,
        MOBILE_SUMMARY_STATS.toleratingSessions,
        `${col('lastSeen')} = MAX(end_time)`,
        `${col('platforms')} = VALUES(platform)`,
        `${col('frameworks')} = VALUES(app.framework)`,
        `${col('environments')} = VALUES(environment)`,
      ].join(', ')} BY ${MOBILE_FIELDS.serviceName}`
    )
    .pipe(`SORT ${col('sessions')} DESC, ${MOBILE_FIELDS.serviceName} ASC`)
    .pipe(`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`);

/** The newest release of each listed application, as `mobileLatestReleasesQuery` orders them. */
export const latestReleasesQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  mobileLatestReleasesQuery(indices, MAX_APPLICATIONS_PER_SOURCE);

/** Every environment of the mobile applications, for the picker. */
export const environmentsQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  mobileEnvironmentsQuery(mobileSessionSummaries(indices));

/** Sessions, crashed, frustrated and tolerating sessions per application, for the previous-period comparison. */
export const previousApplicationsCrashQuery = (indices: MobileSummaryIndices): ComposerQuery =>
  namedSessionSummaries(indices)
    .pipe(
      `STATS ${MOBILE_SUMMARY_STATS.sessions}, ${MOBILE_SUMMARY_STATS.crashedSessions}, ${MOBILE_SUMMARY_STATS.frustratedSessions}, ${MOBILE_SUMMARY_STATS.toleratingSessions} BY ${MOBILE_FIELDS.serviceName}`
    )
    .pipe(`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`);
