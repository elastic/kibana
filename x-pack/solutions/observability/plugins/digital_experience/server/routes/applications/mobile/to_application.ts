/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { castArray, uniq } from 'lodash';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../../common/application_source';
import { crashFreeShareOf } from '../../../../common/mobile/crash_rate';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../../common/mobile/fields';
import {
  experienceCountsOf,
  experienceScore,
  NO_EXPERIENCE_COUNTS,
} from '../../../../common/experience_score';
import { toComparedValue } from '../../../../common/compared_value';
import type { MobileApplicationSummary } from '../../../../common/types/applications';
import { toFramework, toPlatforms, toRelease } from '../../../lib/mobile/rows';
import { MAX_ENVIRONMENTS_PER_APPLICATION } from '../constants';

/** A `VALUES` column: a single value when there is one. */
type ValuesColumn = string | string[] | null;

/** One row of `applicationsQuery`. */
export interface MobileApplicationRow {
  [MOBILE_FIELDS.serviceName]: string;
  [RESULT_COLUMNS.sessions]: number;
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.exceptions]: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
  [RESULT_COLUMNS.crashedUsers]?: number;
  [RESULT_COLUMNS.frustratedSessions]?: number;
  [RESULT_COLUMNS.toleratingSessions]?: number;
  [RESULT_COLUMNS.platforms]: ValuesColumn;
  [RESULT_COLUMNS.frameworks]?: ValuesColumn;
  [RESULT_COLUMNS.environments]?: ValuesColumn;
  [RESULT_COLUMNS.lastSeen]: string | null;
}

/** The environments, once each, up to `MAX_ENVIRONMENTS_PER_APPLICATION` as the web rows. */
const toApplicationEnvironments = (values: ValuesColumn | undefined): string[] =>
  uniq(castArray(values ?? [])).slice(0, MAX_ENVIRONMENTS_PER_APPLICATION);

/** One row of `applicationsQuery` as an application of the list. */
export const toApplication = (
  row: MobileApplicationRow,
  latestRelease: string | null,
  previousCrashFreeSessions: number | null = null,
  previousExperienceScore: number | null = null,
  scored = true
): MobileApplicationSummary => {
  const {
    [MOBILE_FIELDS.serviceName]: serviceName,
    [RESULT_COLUMNS.sessions]: sessions = 0,
    [RESULT_COLUMNS.users]: users = 0,
    [RESULT_COLUMNS.exceptions]: exceptions = 0,
    [RESULT_COLUMNS.crashedSessions]: crashedSessions = 0,
    [RESULT_COLUMNS.frustratedSessions]: frustratedSessions = 0,
    [RESULT_COLUMNS.toleratingSessions]: toleratingSessions = 0,
    [RESULT_COLUMNS.platforms]: platforms,
    [RESULT_COLUMNS.frameworks]: frameworks,
    [RESULT_COLUMNS.environments]: environments,
    [RESULT_COLUMNS.lastSeen]: lastSeen,
  } = row;
  // Unscored, the counts are of the sessions summarized so far: none, as the score shows none.
  const experienceCounts = scored
    ? experienceCountsOf(sessions, frustratedSessions, toleratingSessions)
    : NO_EXPERIENCE_COUNTS;
  return {
    serviceName,
    source: APPLICATION_SOURCE.otel,
    applicationType: APPLICATION_TYPE.mobile,
    platforms: toPlatforms(platforms),
    framework: toFramework(frameworks),
    environments: toApplicationEnvironments(environments),
    latestRelease: toRelease(latestRelease),
    sessions: { count: sessions },
    users: { count: users },
    crashFreeSessions: toComparedValue(
      crashFreeShareOf(sessions, crashedSessions),
      previousCrashFreeSessions
    ),
    experienceScore: toComparedValue(experienceScore(experienceCounts), previousExperienceScore),
    experienceCounts,
    errorRate: sessions > 0 ? exceptions / sessions : null,
    lastSeen: lastSeen ?? null,
  };
};
