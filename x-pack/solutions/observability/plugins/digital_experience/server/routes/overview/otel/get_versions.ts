/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { extrapolatedCount } from '../../../../common/session_sampling';
import type {
  NewErrorGroup,
  VersionComparisonResponse,
  VersionMetrics,
  VersionRow,
  VersionTrendPoint,
  VersionTrendsResponse,
  VersionsResponse,
} from '../../../../common/types/versions';
import {
  VERSION_FIRST_SEEN_LOOKBACK_MS,
  selectVersions,
  markBaselineVersions,
  sortByFirstSeen,
  versionsBefore,
  type VersionIdentity,
} from '../../../../common/versions';
import { runEsql } from '../../../lib/esql';
import { getHistogramInterval } from '../../../lib/helpers/time_series';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import type { ApplicationSearch } from '../../application_tab_route';
import { errorsEnvironmentsSearch } from '../../errors/otel/environments_search';
import { periodFilter } from './get_otel_overview_kpis';
import {
  MAX_VERSIONS,
  NEW_ERROR_GROUPS_ROWS,
  newErrorGroupsQuery,
  versionErrorsTrendQuery,
  versionLcpTrendQuery,
  versionCountsQuery,
  versionVitalsQuery,
  versionsFirstSeenQuery,
  type NewErrorGroupRow,
  type VersionCountsRow,
  type VersionErrorsTrendRow,
  type VersionLcpTrendRow,
  type VersionFirstSeenRow,
  type VersionVitalsRow,
} from './versions_query';

/** Metrics of a version, or of versions together, and when they were last seen. */
interface VersionStats {
  metrics: VersionMetrics;
  lastSeen: number;
}

/** The comparison is across versions, so a selected app version filter must not narrow it. */
const withoutVersionFilter = (filters: OverviewFilters = {}): OverviewFilters =>
  omit(filters, 'appVersion');

/** The sessions that were recorded: the rows' counts as they are, not scaled up. */
const recordedSessionsOf = (rows: readonly VersionCountsRow[]): number =>
  rows.reduce((total, { sessions = 0 }) => total + sessions, 0);

const countOf = (rows: readonly VersionCountsRow[], column: keyof VersionCountsRow): number =>
  extrapolatedCount(rows, (row) => {
    const value = row[column];
    return typeof value === 'number' ? value : undefined;
  });

const latest = (rows: readonly VersionCountsRow[]): number =>
  rows.reduce((last, { last_seen: seen }) => Math.max(last, seen ? Date.parse(seen) : 0), 0);

/**
 * The stats of every version in the time range keyed by version, or of `versions` pooled under
 * the empty key. The counts of each session rate are scaled up to all sessions.
 */
const getStats = async (
  search: ApplicationSearch,
  operationName: string,
  { versions, pooled = false }: { versions?: readonly string[]; pooled?: boolean } = {}
): Promise<Map<string, VersionStats>> => {
  const { esClient, start, end, indices } = search;
  const filters = withoutVersionFilter(search.filters);
  const filter = periodFilter(search, start, end);
  const options = { versions, pooled };
  const [countRows, vitalRows] = await Promise.all([
    runEsql<VersionCountsRow>(
      esClient,
      `${operationName}_counts`,
      versionCountsQuery(filters, indices, options),
      filter
    ),
    runEsql<VersionVitalsRow>(
      esClient,
      `${operationName}_vitals`,
      versionVitalsQuery(filters, indices, options),
      filter
    ),
  ]);

  const countsByVersion = new Map<string, VersionCountsRow[]>();
  countRows.forEach((row) => {
    const key = row.app_version ?? '';
    countsByVersion.set(key, [...(countsByVersion.get(key) ?? []), row]);
  });
  const vitalsByVersion = new Map(vitalRows.map((row) => [row.app_version ?? '', row]));

  return new Map(
    [...countsByVersion].map(([key, rows]) => {
      const vitals = vitalsByVersion.get(key);
      return [
        key,
        {
          lastSeen: latest(rows),
          metrics: {
            sessions: countOf(rows, 'sessions'),
            recordedSessions: recordedSessionsOf(rows),
            pageLoads: countOf(rows, 'page_loads'),
            lcp: vitals?.lcp ?? null,
            inp: vitals?.inp ?? null,
            cls: vitals?.cls ?? null,
            jsErrors: countOf(rows, 'js_errors'),
            httpRequests: countOf(rows, 'http_requests'),
            failedHttpRequests: countOf(rows, 'failed_http_requests'),
          },
        },
      ];
    })
  );
};

/**
 * When each version was first seen, looking back `VERSION_FIRST_SEEN_LOOKBACK_MS` before the time
 * range: the first sighting acts as the deploy marker. Not narrowed by the Overview's filters or
 * its query.
 */
const getFirstSeen = async (search: ApplicationSearch): Promise<VersionIdentity[]> => {
  const { esClient, start, end, indices } = search;
  const rows = await runEsql<VersionFirstSeenRow>(
    esClient,
    'get_application_versions_first_seen',
    versionsFirstSeenQuery(indices),
    periodFilter({ ...search, kuery: undefined }, start - VERSION_FIRST_SEEN_LOOKBACK_MS, end)
  );
  return markBaselineVersions(
    rows.map((row) => ({ version: row.app_version, firstSeen: Date.parse(row.first_seen) })),
    start - VERSION_FIRST_SEEN_LOOKBACK_MS
  );
};

/**
 * The place of a version that the first-seen query doesn't list. The query keeps the newest
 * `MAX_VERSIONS` first seen, so with a full list the version is older than all of them. Otherwise
 * the query saw no page view of it, and its last sighting in the range is the latest it can have
 * been first seen.
 */
const unlistedIdentity = (
  version: string,
  lastSeen: number,
  listed: readonly VersionIdentity[]
): VersionIdentity => {
  const [oldest] = sortByFirstSeen(listed);
  return oldest && listed.length >= MAX_VERSIONS
    ? { version, firstSeen: oldest.firstSeen - 1, isBaseline: oldest.isBaseline }
    : { version, firstSeen: lastSeen, isBaseline: false };
};

const toRow = (
  { version, firstSeen, isBaseline = false }: VersionIdentity,
  { metrics, lastSeen }: VersionStats
): VersionRow => ({ version, firstSeen, lastSeen, isBaseline, ...metrics });

/**
 * The busiest versions of one EDOT Browser application and the newest, with their metrics over the
 * time range, newest first seen first.
 */
export const getVersions = async (
  search: ApplicationSearch,
  { includeEnvironments = false }: { includeEnvironments?: boolean } = {}
): Promise<VersionsResponse> => {
  const [stats, firstSeen, environmentsResponse] = await Promise.all([
    getStats(search, 'get_application_versions'),
    getFirstSeen(search),
    // Only the versions page has a picker for them, whatever the selected environment.
    includeEnvironments
      ? search.esClient.search(
          'get_application_versions_environments',
          errorsEnvironmentsSearch({ ...search, kuery: undefined })
        )
      : undefined,
  ]);
  const identityOf = new Map(firstSeen.map((identity) => [identity.version, identity]));
  const rows = [...stats].map(([version, versionStats]) =>
    toRow(
      identityOf.get(version) ?? unlistedIdentity(version, versionStats.lastSeen, firstSeen),
      versionStats
    )
  );
  return {
    serviceName: search.serviceName,
    ...(environmentsResponse && {
      environments: sortEnvironments(pickerEnvironments(environmentsResponse.aggregations)),
    }),
    versions: selectVersions(rows),
    totalVersions: rows.length,
  };
};

const toNewErrorGroup = (row: NewErrorGroupRow): NewErrorGroup => ({
  fingerprint: row.fingerprint,
  type: row.type ?? null,
  message: row.message ?? null,
  events: row.events,
});

/**
 * `version` against the version first seen right before it and against all the versions before it
 * pooled, and the JS error groups that it brought: no earlier version has them.
 */
export const getVersionComparison = async (
  search: ApplicationSearch,
  version: string
): Promise<VersionComparisonResponse> => {
  const filters = withoutVersionFilter(search.filters);
  const { esClient, start, indices } = search;
  const [firstSeen, selectedStats] = await Promise.all([
    getFirstSeen(search),
    getStats(search, 'get_application_version', { versions: [version] }),
  ]);
  const selected = selectedStats.get(version);
  // A version the first-seen query doesn't list is placed as the table does.
  const known =
    firstSeen.find((candidate) => candidate.version === version) ??
    (selected ? unlistedIdentity(version, selected.lastSeen, firstSeen) : undefined);
  if (!known) {
    return {
      version: null,
      previous: null,
      earlierVersions: 0,
      allPrevious: null,
      newErrorGroups: [],
      hasMoreNewErrorGroups: false,
    };
  }
  const before = versionsBefore(
    [...firstSeen.filter((v) => v.version !== version), known],
    version
  );
  const previousVersions = before.map((candidate) => candidate.version);
  const previous = before[before.length - 1];

  const [previousStats, pooledStats, errorRows] = await Promise.all([
    previous
      ? getStats(search, 'get_application_previous_version', { versions: [previous.version] })
      : undefined,
    previousVersions.length > 0
      ? getStats(search, 'get_application_previous_versions', {
          versions: previousVersions,
          pooled: true,
        })
      : undefined,
    // Every group of the first version is new to it, which is no news
    previousVersions.length > 0
      ? runEsql<NewErrorGroupRow>(
          esClient,
          'get_application_version_new_error_groups',
          newErrorGroupsQuery(filters, indices, { version, previousVersions, rangeStart: start }),
          // The lookback too, so a group an earlier version had before the range isn't new.
          periodFilter(search, start - VERSION_FIRST_SEEN_LOOKBACK_MS, search.end)
        )
      : [],
  ]);

  const previousVersionStats = previous ? previousStats?.get(previous.version) : undefined;
  const pooled = pooledStats?.get('');
  return {
    version: selected ? toRow(known, selected) : null,
    previous: previous && previousVersionStats ? toRow(previous, previousVersionStats) : null,
    earlierVersions: previousVersions.length,
    allPrevious: pooled ? { versions: previousVersions.length, metrics: pooled.metrics } : null,
    newErrorGroups: errorRows.slice(0, NEW_ERROR_GROUPS_ROWS).map(toNewErrorGroup),
    hasMoreNewErrorGroups: errorRows.length > NEW_ERROR_GROUPS_ROWS,
  };
};

/**
 * LCP and JS errors per page load of `versions` over the time range, in the buckets the time range
 * gets, lined up with `timeZone`: the comparison draws them, each version a line.
 */
export const getVersionTrends = async (
  search: ApplicationSearch,
  versions: readonly string[],
  timeZone?: string
): Promise<VersionTrendsResponse> => {
  const { esClient, start, end, indices } = search;
  const filters = withoutVersionFilter(search.filters);
  const filter = periodFilter(search, start, end);
  const interval = getHistogramInterval(start, end);
  const [lcpRows, errorRows] = await Promise.all([
    runEsql<VersionLcpTrendRow>(
      esClient,
      'get_application_version_lcp_trend',
      versionLcpTrendQuery(filters, indices, versions, interval),
      filter,
      timeZone
    ),
    runEsql<VersionErrorsTrendRow>(
      esClient,
      'get_application_version_errors_trend',
      versionErrorsTrendQuery(filters, indices, versions, interval),
      filter,
      timeZone
    ),
  ]);
  const pointOf = (bucket: string, version: string, value: number): VersionTrendPoint => ({
    time: Date.parse(bucket),
    version,
    value,
  });
  return {
    histogram: { interval, start, end },
    lcp: lcpRows.flatMap(({ bucket, app_version: version, p75 }) =>
      typeof p75 === 'number' ? [pointOf(bucket, version, p75)] : []
    ),
    jsErrorsPerLoad: errorRows.flatMap(
      ({ bucket, app_version: version, page_loads: loads = 0, js_errors: errors = 0 }) =>
        loads > 0 ? [pointOf(bucket, version, errors / loads)] : []
    ),
  };
};
