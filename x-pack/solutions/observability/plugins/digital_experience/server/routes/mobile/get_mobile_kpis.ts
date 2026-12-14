/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { compact } from 'lodash';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { toAppStart, type StartType } from '../../../common/mobile/app_starts';
import { crashFreeShareOf, crashRateOf } from '../../../common/mobile/crash_rate';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import { toComparedValue, type KpiRow } from '../../../common/mobile/kpis';
import type { ComparedAppStart, MobileKpisResponse } from '../../../common/types/mobile';
import { runEsql } from '../../lib/esql';
import {
  mobileEnvironmentsQuery,
  mobileKpiQuery,
  mobileOsNamesQuery,
  mobileReleasesQuery,
  mobileSessionSummaries,
  mobileSummariesScopeQuery,
  previousPeriodInSummaries,
  type MobileSummaryIndices,
} from '../../lib/mobile/summary_queries';
import { toEnvironments, toOsNames, toPlatforms, toReleases } from '../../lib/mobile/rows';
import type { EnvironmentRow, OsRow, ReleaseRow } from '../../lib/mobile/rows';

export interface GetMobileKpisParams {
  esClient: TracedElasticsearchClient;
  /** The mobile summaries the KPIs read, remote clusters' included. */
  indices: MobileSummaryIndices;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** `SummariesReach.from` of the mobile summaries; null without them. */
  summariesFrom: number | null;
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
}: GetMobileKpisParams): Promise<Omit<MobileKpisResponse, 'isPartial'>> => {
  const previous = previousPeriodInSummaries(start, end, summariesFrom);
  const { release, osName, ...application } = filters;
  const scope = { ...application, start, end, overlap: true };

  // The pickers list what the application reported, whatever their own filter: the releases on the
  // selected OS, the OS names on any release.
  const [[current], [before], releaseRows, osRows, environmentRows] = await Promise.all([
    runEsql<KpiRow>(
      esClient,
      'get_mobile_kpis',
      mobileKpiQuery(indices),
      mobileSummariesScopeQuery({ ...scope, osName, release, environment })
    ),
    previous
      ? runEsql<KpiRow>(
          esClient,
          'get_mobile_kpis_previous',
          mobileKpiQuery(indices),
          mobileSummariesScopeQuery({ ...scope, ...previous, osName, release, environment })
        )
      : Promise.resolve([]),
    runEsql<ReleaseRow>(
      esClient,
      'get_mobile_releases',
      mobileReleasesQuery(indices),
      mobileSummariesScopeQuery({ ...scope, osName, environment })
    ),
    runEsql<OsRow>(
      esClient,
      'get_mobile_os_names',
      mobileOsNamesQuery(indices),
      mobileSummariesScopeQuery({ ...scope, environment })
    ),
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_application_environments',
      mobileEnvironmentsQuery(mobileSessionSummaries(indices)),
      mobileSummariesScopeQuery(scope)
    ),
  ]);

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
    errorRate: toComparedValue(errorRateOf(current), errorRateOf(before)),
    coldStart: comparedAppStart(current, before, 'cold'),
    warmStart: comparedAppStart(current, before, 'warm'),
    releases: toReleases(releaseRows),
    osNames: toOsNames(osRows),
    platforms: toPlatforms(
      compact(osRows.map(({ [RESULT_COLUMNS.platform]: platform }) => platform))
    ),
    environments: toEnvironments(environmentRows),
  };
};
