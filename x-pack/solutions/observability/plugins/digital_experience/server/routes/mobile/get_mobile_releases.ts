/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { groupBy, orderBy, sortBy } from 'lodash';
import { partitionFilterValues } from '../../../common/filter_values';
import { isRolloutAfter } from '../../../common/release_markers';
import { toAppStart } from '../../../common/mobile/app_starts';
import { crashRateOf } from '../../../common/mobile/crash_rate';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { reportedFreezeSessions, type FreezeReports } from '../../../common/mobile/freezes';
import {
  MIN_BUCKET_SESSIONS,
  MIN_RELEASE_SESSIONS,
  OTHER_RELEASE_KEY,
  TOP_RELEASES,
  type OtherReleaseStatsRow,
  type ReleaseFirstSeenRow,
  type ReleaseSeriesRow,
  type ReleaseStatsRow,
} from '../../../common/mobile/releases';
import { shareOf } from '../../../common/mobile/series';
import type {
  MobileReleaseMarker,
  MobileReleasePoint,
  MobileReleaseRow,
  MobileReleaseSeries,
  MobileReleasesResponse,
} from '../../../common/types/mobile';
import { runEsql } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';
import { RELEASE_VERSION_PATTERN } from '../../lib/mobile/queries';
import {
  getMobileFreezeReports,
  mobileOtherReleaseStatsQuery,
  mobileReleaseFirstSeenQuery,
  mobileReleaseHistoryScopeQuery,
  mobileReleaseSeriesQuery,
  mobileReleaseStatsQuery,
  mobileSummariesScopeQuery,
} from '../../lib/mobile/summary_queries';
import type { MobileSeriesSearch } from './mobile_params';
import { toSources } from '../../../common/indices';

interface ReleaseDetails {
  otherRows: OtherReleaseStatsRow[];
  seriesRows: ReleaseSeriesRow[];
  firstSeenRows: ReleaseFirstSeenRow[];
  bucketTimestamps: number[];
}

interface ReleaseRows extends ReleaseDetails {
  statsRows: ReleaseStatsRow[];
}

const NO_FREEZE_REPORTS: FreezeReports = { anr: false, hang: false };

const NO_DETAILS: ReleaseDetails = {
  otherRows: [],
  seriesRows: [],
  firstSeenRows: [],
  bucketTimestamps: [],
};

const errorRateOf = (sessions: number, exceptions: number): number | null =>
  sessions > 0 ? exceptions / sessions : null;

const NUMERIC_RELEASE = new RegExp(`^${RELEASE_VERSION_PATTERN}$`);

/** Compares releases of `RELEASE_VERSION_PATTERN` by their numbers: `1.10` is above `1.9`. */
const compareReleases = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true });

/**
 * The `releases` first seen in `[start, end)`, a rollout after the application's first session
 * (`isRolloutAfter`), that are above every numeric release first seen before them.
 */
const releaseMarkers = (
  rows: readonly ReleaseFirstSeenRow[],
  releases: ReadonlySet<string>,
  { start, end }: { start: number; end: number }
): MobileReleaseMarker[] => {
  const seen = sortBy(
    rows.map((row) => ({
      release: row[RESULT_COLUMNS.release],
      firstSeen: Date.parse(row[RESULT_COLUMNS.firstSeen]),
      appFirstSeen: Date.parse(row[RESULT_COLUMNS.appFirstSeen]),
    })),
    'firstSeen'
  );
  const isMarked = ({ release, firstSeen, appFirstSeen }: (typeof seen)[number]): boolean =>
    releases.has(release) &&
    NUMERIC_RELEASE.test(release) &&
    firstSeen >= start &&
    firstSeen < end &&
    isRolloutAfter(firstSeen, appFirstSeen) &&
    seen.every(
      (earlier) =>
        earlier.firstSeen >= firstSeen ||
        !NUMERIC_RELEASE.test(earlier.release) ||
        compareReleases(release, earlier.release) > 0
    );
  return seen.filter(isMarked).map(({ release, firstSeen }) => ({ release, firstSeen }));
};

/** The release health of an application from its session summaries: its top releases and "Other", their trends and markers. */
export const getMobileReleases = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  timeZone,
  logger,
}: MobileSeriesSearch & { logger: Logger }): Promise<MobileReleasesResponse> => {
  const histogram = { interval: getHistogramInterval(start, end), start, end };
  const scope = (overlap: boolean) =>
    mobileSummariesScopeQuery({ ...filters, environment, start, end, overlap });

  // Without it, the releases lose their freeze rates only, not their whole health
  const freezeReports = getMobileFreezeReports({
    esClient,
    indices,
    serviceName: filters.serviceName,
    start,
    end,
    environment,
  }).catch((error: Error) => {
    logger.warn(`Couldn't read whether ${filters.serviceName} reports freezes: ${error.message}`);
    return null;
  });
  // First, as the stats ask only for the freeze sessions the reports need
  const statsReports = async (): Promise<FreezeReports> =>
    (await freezeReports) ?? NO_FREEZE_REPORTS;

  const statsOf = async (limit: number) =>
    runEsql<ReleaseStatsRow>(
      esClient,
      'get_mobile_release_stats',
      mobileReleaseStatsQuery(indices, limit, await statsReports()),
      scope(true)
    );

  const detailsOf = async (releases: string[], hasOther: boolean): Promise<ReleaseDetails> => {
    const [otherRows, seriesRows, firstSeenRows, bucketTimestamps] = await Promise.all([
      hasOther
        ? runEsql<OtherReleaseStatsRow>(
            esClient,
            'get_mobile_release_other_stats',
            mobileOtherReleaseStatsQuery(indices, releases, await statsReports()),
            scope(true)
          )
        : [],
      runEsql<ReleaseSeriesRow>(
        esClient,
        'get_mobile_release_series',
        mobileReleaseSeriesQuery(indices, releases, histogram.interval),
        scope(false),
        timeZone
      ),
      runEsql<ReleaseFirstSeenRow>(
        esClient,
        'get_mobile_release_first_seen',
        mobileReleaseFirstSeenQuery(indices),
        mobileReleaseHistoryScopeQuery({ ...filters, environment })
      ),
      getBucketTimestamps({
        esClient,
        operationName: 'get_mobile_release_buckets',
        start,
        end,
        interval: histogram.interval,
        timeZone,
        indices: toSources(indices.mobileSessions),
      }),
    ]);
    return { otherRows, seriesRows, firstSeenRows, bucketTimestamps };
  };

  // The included releases are the groups, without "Other", so every query runs at once
  const fetchReleases = async (releases: string[]): Promise<ReleaseRows> => {
    const [statsRows, details] = await Promise.all([
      statsOf(releases.length),
      detailsOf(releases, false),
    ]);
    return { statsRows, ...details };
  };

  // One more than the top releases tells whether any are left for "Other"
  const fetchTopReleases = async (): Promise<ReleaseRows> => {
    const rows = await statsOf(TOP_RELEASES + 1);
    const statsRows = rows.slice(0, TOP_RELEASES);
    if (statsRows.length === 0) {
      return { statsRows, ...NO_DETAILS };
    }
    const releases = statsRows.map(({ [RESULT_COLUMNS.release]: release }) => release);
    return { statsRows, ...(await detailsOf(releases, rows.length > TOP_RELEASES)) };
  };

  // Excluded releases only narrow the top releases, as the scope leaves them out
  const { include: includedReleases } = partitionFilterValues(filters.filters?.release ?? []);
  const [{ statsRows, otherRows, seriesRows, firstSeenRows, bucketTimestamps }, reports] =
    await Promise.all([
      includedReleases.length > 0 ? fetchReleases(includedReleases) : fetchTopReleases(),
      freezeReports,
    ]);
  if (statsRows.length === 0) {
    return { histogram, releases: [], series: [], markers: [] };
  }

  const toRow = (release: string, kpis: OtherReleaseStatsRow): MobileReleaseRow => {
    const sessions = kpis[RESULT_COLUMNS.sessions] ?? 0;
    const coldStart = toAppStart(kpis, 'cold');
    // Not a confident 0% for a platform whose SDK may not detect freezes
    const freezes = reports && reportedFreezeSessions(kpis, reports);
    return {
      release,
      isOther: release === OTHER_RELEASE_KEY,
      sessions,
      users: kpis[RESULT_COLUMNS.users] ?? 0,
      crashRate:
        sessions >= MIN_RELEASE_SESSIONS
          ? crashRateOf(sessions, kpis[RESULT_COLUMNS.crashedSessions] ?? 0)
          : null,
      errorRate:
        sessions >= MIN_RELEASE_SESSIONS
          ? errorRateOf(sessions, kpis[RESULT_COLUMNS.exceptions] ?? 0)
          : null,
      freezesReported: freezes ? freezes.sessions > 0 : null,
      freezeRate:
        freezes && freezes.sessions >= MIN_RELEASE_SESSIONS
          ? shareOf(freezes.sessions, freezes.freezeSessions)
          : null,
      // The same floor as the rates, so a release's row is all shown or all held back
      coldStart: sessions >= MIN_RELEASE_SESSIONS ? coldStart.avg : null,
      coldStarts: coldStart.count,
    };
  };
  const rows = [
    ...statsRows.map((row) => toRow(row[RESULT_COLUMNS.release], row)),
    ...otherRows.map((row) => toRow(OTHER_RELEASE_KEY, row)),
  ];
  // The stats query's order, so equal releases keep their order and colours; "Other" last
  const releases = orderBy(rows, ['isOther', 'sessions', 'release'], ['asc', 'desc', 'desc']);

  const pointRows = seriesRows.map((row) => {
    const sessions = row[RESULT_COLUMNS.sessions] ?? 0;
    const point: MobileReleasePoint = {
      timestamp: Date.parse(row[RESULT_COLUMNS.bucket]),
      sessions,
      // A bucket with few sessions swings from 0 to a spike on one crash or exception.
      crashRate:
        sessions >= MIN_BUCKET_SESSIONS
          ? crashRateOf(sessions, row[RESULT_COLUMNS.crashedSessions] ?? 0)
          : null,
      errorRate:
        sessions >= MIN_BUCKET_SESSIONS
          ? errorRateOf(sessions, row[RESULT_COLUMNS.exceptions] ?? 0)
          : null,
    };
    return { release: row[RESULT_COLUMNS.releaseGroup] ?? OTHER_RELEASE_KEY, point };
  });
  // Every bucket, so the charts don't draw across the empty ones
  const timestamps =
    pointRows.length === 0
      ? []
      : allBucketTimestamps(
          bucketTimestamps,
          pointRows.map(({ point }) => point.timestamp)
        );
  const pointsByRelease = groupBy(pointRows, 'release');

  const series: MobileReleaseSeries[] = releases.map(({ release, isOther }) => ({
    release,
    isOther,
    points: fillBuckets(
      (pointsByRelease[release] ?? []).map(({ point }) => point),
      timestamps,
      (timestamp) => ({ timestamp, sessions: 0, crashRate: null, errorRate: null })
    ),
  }));

  const markers = releaseMarkers(
    firstSeenRows,
    new Set(statsRows.map(({ [RESULT_COLUMNS.release]: release }) => release)),
    { start, end }
  );

  return { histogram, releases, series, markers };
};
