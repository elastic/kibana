/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { compact } from 'lodash';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { toAppStart, type StartType } from '../../../common/mobile/app_starts';
import {
  crashFreeShareOf,
  crashRateOf,
  mobilePanelRangeQuery,
} from '../../../common/mobile/crash_rate';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { withoutMobileFilters, type MobilePanelFilters } from '../../../common/mobile/filters';
import type { MobileFilterName } from '../../../common/mobile/mobile_filters';
import {
  getPreviousPeriod,
  toComparedValue,
  withKpiStats,
  type KpiRow,
} from '../../../common/mobile/kpis';
import type { ComparedAppStart, MobileKpisResponse } from '../../../common/types/mobile';
import { mobileTimeFilter, runEsql } from '../../lib/esql';
import {
  withEnvironmentCounts,
  withNetworkCounts,
  withNewestReleasesFirst,
  withOsCounts,
  withOsVersionCounts,
  withPlatforms,
  withReleaseCounts,
} from '../../lib/mobile/queries';
import {
  toEnvironments,
  toNetworkTypes,
  toOsNames,
  toOsVersions,
  toPlatforms,
  toReleases,
} from '../../lib/mobile/rows';
import type {
  EnvironmentRow,
  NetworkTypeRow,
  OsRow,
  OsVersionRow,
  PlatformRow,
  ReleaseRow,
} from '../../lib/mobile/rows';

export interface GetMobileKpisParams {
  esClient: TracedElasticsearchClient;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
}

/** Releases listed in the release picker. */
const MAX_RELEASE_ROWS = 1000;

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
 * The KPI row of an application: the period's values against the period of equal length before.
 * The route adds whether the user reads every index.
 */
export const getMobileKpis = async ({
  esClient,
  filters,
  start,
  end,
  environment,
}: GetMobileKpisParams): Promise<Omit<MobileKpisResponse, 'isPartial'>> => {
  const previous = getPreviousPeriod(start, end);
  const application = { serviceName: filters.serviceName };
  const rangeFilter = mobileTimeFilter(start, end, environment);
  // A picker lists what the application reported in the other filters, whatever its own, so its
  // other values stay selectable and each counts the sessions the page would show.
  const pickerQuery = (name: MobileFilterName) =>
    mobilePanelRangeQuery(withoutMobileFilters(filters, [name]), start, end);

  const [
    [current],
    [before],
    releaseRows,
    osRows,
    osVersionRows,
    networkRows,
    platformRows,
    environmentRows,
  ] = await Promise.all([
    runEsql<KpiRow>(
      esClient,
      'get_mobile_kpis',
      withKpiStats(mobilePanelRangeQuery(filters, start, end)),
      rangeFilter
    ),
    runEsql<KpiRow>(
      esClient,
      'get_mobile_kpis_previous',
      withKpiStats(mobilePanelRangeQuery(filters, previous.start, previous.end)),
      mobileTimeFilter(previous.start, previous.end, environment)
    ),
    runEsql<ReleaseRow>(
      esClient,
      'get_mobile_releases',
      withNewestReleasesFirst(withReleaseCounts(pickerQuery('release'), MAX_RELEASE_ROWS)),
      rangeFilter
    ),
    runEsql<OsRow>(esClient, 'get_mobile_os_names', withOsCounts(pickerQuery('os')), rangeFilter),
    runEsql<OsVersionRow>(
      esClient,
      'get_mobile_os_versions',
      withOsVersionCounts(pickerQuery('osVersion')),
      rangeFilter
    ),
    runEsql<NetworkTypeRow>(
      esClient,
      'get_mobile_network_types',
      withNetworkCounts(pickerQuery('network')),
      rangeFilter
    ),
    // The header's platforms are the application's, whatever the filters.
    runEsql<PlatformRow>(
      esClient,
      'get_mobile_platforms',
      withPlatforms(mobilePanelRangeQuery(application, start, end)),
      rangeFilter
    ),
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_application_environments',
      withEnvironmentCounts(mobilePanelRangeQuery(application, start, end)),
      mobileTimeFilter(start, end, undefined)
    ),
  ]);

  return {
    hasData: (kpiOf(current, RESULT_COLUMNS.docs) ?? 0) > 0,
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
    osVersions: toOsVersions(osVersionRows),
    networkTypes: toNetworkTypes(networkRows),
    platforms: toPlatforms(
      compact(platformRows.map(({ [RESULT_COLUMNS.platform]: platform }) => platform))
    ),
    environments: toEnvironments(environmentRows),
  };
};
