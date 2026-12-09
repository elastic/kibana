/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../../common/mobile/fields';
import { withLatestReleases } from '../../../lib/mobile/queries';
import {
  MOBILE_SUMMARY_STATS,
  mobileEnvironmentsQuery,
  mobileSessionSummaries,
} from '../../../lib/mobile/summary_queries';
import { MAX_APPLICATIONS_PER_SOURCE } from '../constants';

const col = (name: keyof typeof RESULT_COLUMNS): string => RESULT_COLUMNS[name];

const namedSessionSummaries = (): ComposerQuery =>
  mobileSessionSummaries().pipe(`WHERE ${MOBILE_FIELDS.serviceName} IS NOT NULL`);

/**
 * Sessions, users, exceptions, crashed sessions and last seen per application, with the platforms
 * and environments it reported on, most sessions first. Summaries without a service name name no
 * application, so they're left out.
 */
export const applicationsQuery = (): ComposerQuery =>
  namedSessionSummaries()
    .pipe(
      `STATS ${[
        MOBILE_SUMMARY_STATS.sessions,
        MOBILE_SUMMARY_STATS.users,
        MOBILE_SUMMARY_STATS.exceptions,
        MOBILE_SUMMARY_STATS.crashedSessions,
        `${col('lastSeen')} = MAX(end_time)`,
        `${col('platforms')} = VALUES(platform)`,
        `${col('environments')} = VALUES(environment)`,
      ].join(', ')} BY ${MOBILE_FIELDS.serviceName}`
    )
    .pipe(`SORT ${col('sessions')} DESC, ${MOBILE_FIELDS.serviceName} ASC`)
    .pipe(`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`);

/**
 * The newest release of each application over the summaries the filter narrows to, ordered as
 * `withLatestReleases` does, each release first seen at the start of its first session.
 */
export const latestReleasesQuery = (): ComposerQuery =>
  withLatestReleases(
    mobileSessionSummaries().pipe(`EVAL ${MOBILE_FIELDS.serviceVersion} = app.version`),
    esql.exp`start_time`
  ).pipe(`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`);

/** Every environment of the mobile applications, for the picker. */
export const environmentsQuery = (): ComposerQuery => mobileEnvironmentsQuery();

/** Sessions and crashed sessions per application, for the previous-period comparison. */
export const previousApplicationsCrashQuery = (): ComposerQuery =>
  namedSessionSummaries()
    .pipe(
      `STATS ${MOBILE_SUMMARY_STATS.sessions}, ${MOBILE_SUMMARY_STATS.crashedSessions} BY ${MOBILE_FIELDS.serviceName}`
    )
    .pipe(`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`);
