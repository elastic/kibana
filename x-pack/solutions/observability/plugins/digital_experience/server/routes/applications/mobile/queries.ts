/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import {
  crashRateStats,
  withCrashEventsInRange,
  type CrashEventsRange,
} from '../../../../common/mobile/crash_rate';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import { mobileDocuments } from '../../../../common/mobile/documents';
import { mobileColumn, resultColumn } from '../../../../common/mobile/fields';
import { kpiStats } from '../../../../common/mobile/kpis';
import { withEnvironmentCounts, withLatestReleases } from '../../../lib/mobile/queries';
import { MAX_APPLICATIONS_PER_SOURCE } from '../constants';

const namedMobileDocuments = (
  range: Pick<CrashEventsRange, 'start' | 'end'>,
  indices: DigitalExperienceIndices
): ComposerQuery =>
  withCrashEventsInRange(
    mobileDocuments({ indices }).pipe`WHERE ${mobileColumn('serviceName')} IS NOT NULL`,
    range
  );

/**
 * Sessions, users, exceptions and last seen per application, with the platforms and environments
 * it reported on, most sessions first; a metric whose field no index maps is 0. Documents without
 * a service name name no application, so they're left out.
 */
export const applicationsQuery = (
  range: Pick<CrashEventsRange, 'start' | 'end'>,
  indices: DigitalExperienceIndices
): ComposerQuery =>
  namedMobileDocuments(range, indices).pipe`STATS ${[
    ...kpiStats(),
    esql.exp`${resultColumn('lastSeen')} = MAX(@timestamp)`,
    esql.exp`${resultColumn('platforms')} = VALUES(${resultColumn('platform')})`,
    esql.exp`${resultColumn('environments')} = VALUES(${mobileColumn('environment')})`,
    esql.exp`${resultColumn('environmentNames')} = VALUES(${mobileColumn('environmentName')})`,
  ]} BY ${mobileColumn('serviceName')}`.pipe`SORT ${resultColumn('sessions')} DESC, ${mobileColumn(
    'serviceName'
  )} ASC`.pipe`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`;

/**
 * The newest release of each application on any platform in `range`, over the applications of the
 * `filter` the query is run with.
 */
export const latestReleasesQuery = (
  range: Pick<CrashEventsRange, 'start' | 'end'>,
  indices: DigitalExperienceIndices
): ComposerQuery =>
  withLatestReleases(
    withCrashEventsInRange(mobileDocuments({ indices }), range, { releaseSightings: true })
  ).pipe`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`;

/** Every environment of the mobile applications, for the picker. */
export const environmentsQuery = (
  range: Pick<CrashEventsRange, 'start' | 'end'>,
  indices: DigitalExperienceIndices
): ComposerQuery =>
  withEnvironmentCounts(withCrashEventsInRange(mobileDocuments({ indices }), range));

/** Sessions and crashed sessions per application, for the previous-period comparison. */
export const previousApplicationsCrashQuery = (
  range: Pick<CrashEventsRange, 'start' | 'end'>,
  indices: DigitalExperienceIndices
): ComposerQuery =>
  namedMobileDocuments(range, indices)
    .pipe`STATS ${crashRateStats()} BY ${mobileColumn('serviceName')}`
    .pipe`LIMIT ${MAX_APPLICATIONS_PER_SOURCE}`;
