/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { toAppStart, type StartType } from '../../../common/mobile/app_starts';
import { crashFreeShareOf, crashRateOf } from '../../../common/mobile/crash_rate';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import {
  experienceCountsOf,
  experienceScore,
  NO_EXPERIENCE_COUNTS,
  type ExperienceCounts,
} from '../../../common/experience_score';
import { toComparedValue } from '../../../common/compared_value';
import type { KpiRow } from '../../../common/mobile/kpis';
import type { ComparedAppStart, MobileKpisResponse } from '../../../common/types/mobile';
import { runEsql } from '../../lib/esql';
import {
  mobileEnvironmentsQuery,
  mobileKpiQuery,
  mobilePlatformsQuery,
  mobileSessionSummaries,
  mobileSummariesScopeQuery,
  previousPeriodInSummaries,
  canScoreMobileRange,
  type MobileSummaryIndices,
} from '../../lib/mobile/summary_queries';
import { toEnvironments, toFramework, toPlatforms } from '../../lib/mobile/rows';
import type { EnvironmentRow, PlatformsRow } from '../../lib/mobile/rows';

export interface GetMobileKpisParams {
  esClient: TracedElasticsearchClient;
  /** The mobile summaries the KPIs read, remote clusters' included. */
  indices: MobileSummaryIndices;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** Where the mobile summaries hold every session from for a comparison; null without one. */
  summariesFrom: number | null;
  /** Where they start for a score (`MobileSummariesCoverage.scoredFrom`); null gives none. */
  scoredFrom: number | null;
}

/** A KPI of the row; `null` without data, when the row or its column is missing. */
const kpiOf = (row: KpiRow | undefined, column: keyof KpiRow): number | null =>
  row?.[column] ?? null;

const errorRateOf = (row: KpiRow | undefined): number | null => {
  const sessions = kpiOf(row, RESULT_COLUMNS.sessions);
  return sessions ? (kpiOf(row, RESULT_COLUMNS.exceptions) ?? 0) / sessions : null;
};

const rowCrashRateOf = (row: KpiRow | undefined): number | null =>
  crashRateOf(
    kpiOf(row, RESULT_COLUMNS.sessions) ?? 0,
    kpiOf(row, RESULT_COLUMNS.crashedSessions) ?? 0
  );

const rowCrashFreeSessionsOf = (row: KpiRow | undefined): number | null =>
  crashFreeShareOf(
    kpiOf(row, RESULT_COLUMNS.sessions) ?? 0,
    kpiOf(row, RESULT_COLUMNS.crashedSessions) ?? 0
  );

const rowExperienceCountsOf = (row: KpiRow | undefined): ExperienceCounts =>
  experienceCountsOf(
    kpiOf(row, RESULT_COLUMNS.sessions) ?? 0,
    kpiOf(row, RESULT_COLUMNS.frustratedSessions) ?? 0,
    kpiOf(row, RESULT_COLUMNS.toleratingSessions) ?? 0
  );

const rowCrashFreeUsersOf = (row: KpiRow | undefined): number | null =>
  crashFreeShareOf(
    kpiOf(row, RESULT_COLUMNS.users) ?? 0,
    kpiOf(row, RESULT_COLUMNS.crashedUsers) ?? 0
  );

const comparedAppStart = (
  current: KpiRow | undefined,
  before: KpiRow | undefined,
  type: StartType
): ComparedAppStart => {
  const now = toAppStart(current, type);
  const then = toAppStart(before, type);
  return { ...toComparedValue(now.avg, then.avg), count: now.count, previousCount: then.count };
};

/**
 * The KPI row of an application: the period's values against the period of equal length before,
 * read from the mobile session summaries. The route adds whether the user reads every index.
 */
export const getMobileKpis = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  summariesFrom,
  scoredFrom,
}: GetMobileKpisParams): Promise<Omit<MobileKpisResponse, 'isPartial'>> => {
  const previous = previousPeriodInSummaries(start, end, summariesFrom);
  const { serviceName } = filters;
  // The environments and platforms of the application, whatever the filters
  const application = { serviceName, start, end, overlap: true };

  const [[current], [before], [platformRow], environmentRows] = await Promise.all([
    runEsql<KpiRow>(
      esClient,
      'get_mobile_kpis',
      mobileKpiQuery(indices),
      mobileSummariesScopeQuery({ ...application, ...filters, environment })
    ),
    previous
      ? runEsql<KpiRow>(
          esClient,
          'get_mobile_kpis_previous',
          mobileKpiQuery(indices),
          mobileSummariesScopeQuery({ ...application, ...filters, ...previous, environment })
        )
      : Promise.resolve([]),
    runEsql<PlatformsRow>(
      esClient,
      'get_mobile_platforms',
      mobilePlatformsQuery(indices),
      mobileSummariesScopeQuery(application)
    ),
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_application_environments',
      mobileEnvironmentsQuery(mobileSessionSummaries(indices)),
      mobileSummariesScopeQuery(application)
    ),
  ]);

  // Unscored, the counts are of the sessions summarized so far: none, as the score shows none.
  const experienceCounts = canScoreMobileRange(start, scoredFrom)
    ? rowExperienceCountsOf(current)
    : NO_EXPERIENCE_COUNTS;
  return {
    hasData: (kpiOf(current, RESULT_COLUMNS.sessions) ?? 0) > 0,
    sessions: toComparedValue(
      kpiOf(current, RESULT_COLUMNS.sessions),
      kpiOf(before, RESULT_COLUMNS.sessions)
    ),
    users: toComparedValue(
      kpiOf(current, RESULT_COLUMNS.users),
      kpiOf(before, RESULT_COLUMNS.users)
    ),
    crashRate: toComparedValue(rowCrashRateOf(current), rowCrashRateOf(before)),
    crashFreeSessions: toComparedValue(
      rowCrashFreeSessionsOf(current),
      rowCrashFreeSessionsOf(before)
    ),
    crashFreeUsers: toComparedValue(rowCrashFreeUsersOf(current), rowCrashFreeUsersOf(before)),
    experienceScore: toComparedValue(
      experienceScore(experienceCounts),
      experienceScore(rowExperienceCountsOf(before))
    ),
    experienceCounts,
    errorRate: toComparedValue(errorRateOf(current), errorRateOf(before)),
    failedHttpRequests: toComparedValue(
      kpiOf(current, RESULT_COLUMNS.failedHttpRequests),
      kpiOf(before, RESULT_COLUMNS.failedHttpRequests)
    ),
    requestLatency: toComparedValue(
      kpiOf(current, RESULT_COLUMNS.requestLatency),
      kpiOf(before, RESULT_COLUMNS.requestLatency)
    ),
    coldStart: comparedAppStart(current, before, 'cold'),
    warmStart: comparedAppStart(current, before, 'warm'),
    platforms: toPlatforms(platformRow?.[RESULT_COLUMNS.platforms]),
    framework: toFramework(platformRow?.[RESULT_COLUMNS.frameworks]),
    environments: toEnvironments(environmentRows),
  };
};
