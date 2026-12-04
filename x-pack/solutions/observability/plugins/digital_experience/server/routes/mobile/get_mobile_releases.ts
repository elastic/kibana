/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { Logger } from '@kbn/core/server';
import { termsQuery } from '@kbn/es-query';
import { groupBy, orderBy, sortBy } from 'lodash';
import { partitionFilterValues } from '../../../common/filter_values';
import { toAppStart } from '../../../common/mobile/app_starts';
import { crashRateOf, mobilePanelRangeQuery } from '../../../common/mobile/crash_rate';
import { shareOf } from '../../../common/mobile/series';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../common/mobile/fields';
import { reportedFreezeSessions, type FreezeReports } from '../../../common/mobile/freezes';
import {
  MIN_BUCKET_SESSIONS,
  MIN_RELEASE_SESSIONS,
  OTHER_RELEASE_KEY,
  TOP_RELEASES,
  withOtherReleaseStats,
  withReleaseSeries,
  withReleaseStats,
  withReleasesSeen,
  type OtherReleaseStatsRow,
  type ReleaseSeenRow,
  type ReleaseSeriesRow,
  type ReleaseStatsRow,
} from '../../../common/mobile/releases';
import type {
  MobileReleaseMarker,
  MobileReleasePoint,
  MobileReleaseRow,
  MobileReleaseSeries,
  MobileReleasesResponse,
} from '../../../common/types/mobile';
import { CRASH_EVENTS } from '../../../common/otel_data';
import { mobileTimeFilter, runEsql } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import { getFreezeReports } from './get_freeze_reports';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';
import type { MobileSeriesSearch } from './mobile_params';

/** A release seen this long before the range gets no marker. */
const FIRST_SEEN_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

interface ReleaseDetails {
  otherRows: OtherReleaseStatsRow[];
  seriesRows: ReleaseSeriesRow[];
  seenRows: ReleaseSeenRow[];
  bucketTimestamps: number[];
}

interface ReleaseRows extends ReleaseDetails {
  statsRows: ReleaseStatsRow[];
}

const NO_FREEZE_REPORTS: FreezeReports = { anr: false, hang: false };

const NO_DETAILS: ReleaseDetails = {
  otherRows: [],
  seriesRows: [],
  seenRows: [],
  bucketTimestamps: [],
};

const errorRateOf = (sessions: number, exceptions: number): number | null =>
  sessions > 0 ? exceptions / sessions : null;

/** The window's documents of `releases`, and every crash: an EDOT iOS report has its release in its text only. */
const releasesSeenFilter = (
  start: number,
  end: number,
  environment: string | undefined,
  releases: string[]
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      mobileTimeFilter(start, end, environment),
      {
        bool: {
          should: [
            ...termsQuery(MOBILE_FIELDS.serviceVersion, releases),
            ...termsQuery(MOBILE_FIELDS.eventName, [...CRASH_EVENTS]),
          ],
          minimum_should_match: 1,
        },
      },
    ],
  },
});

/**
 * The release health of an application, its trends and markers: the included releases when the
 * release filter has any, its top releases and "Other" otherwise.
 */
export const getMobileReleases = async ({
  esClient,
  filters,
  start,
  end,
  environment,
  timeZone,
  logger,
}: MobileSeriesSearch & { logger: Logger }): Promise<MobileReleasesResponse> => {
  const histogram = { interval: getHistogramInterval(start, end), start, end };
  // A new query each time: `pipe` adds to the query it's called on.
  const query = () => mobilePanelRangeQuery(filters, start, end);

  const rangeFilter = mobileTimeFilter(start, end, environment);

  // Without it, the releases lose their freeze rates only, not their whole health
  const fetchFreezeReports = (): Promise<FreezeReports | null> =>
    getFreezeReports({ esClient, serviceName: filters.serviceName, start, end, environment }).catch(
      (error: Error) => {
        logger.warn(
          `Couldn't read whether ${filters.serviceName} reports freezes: ${error.message}`
        );
        return null;
      }
    );
  // First, as the stats ask only for the freeze sessions the reports need: the lookup is cheap,
  // the stats of a large application aren't
  const freezeReports = fetchFreezeReports();
  const statsReports = async (): Promise<FreezeReports> =>
    (await freezeReports) ?? NO_FREEZE_REPORTS;

  const statsOf = async (limit: number) =>
    runEsql<ReleaseStatsRow>(
      esClient,
      'get_mobile_release_stats',
      withReleaseStats(query(), limit, await statsReports()),
      rangeFilter
    );

  const fetchBucketTimestamps = () =>
    getBucketTimestamps({
      esClient,
      operationName: 'get_mobile_release_buckets',
      start,
      end,
      interval: histogram.interval,
      timeZone,
    });

  const detailsOf = async (releases: string[], hasOther: boolean): Promise<ReleaseDetails> => {
    const [otherRows, seriesRows, seenRows, bucketTimestamps] = await Promise.all([
      hasOther
        ? runEsql<OtherReleaseStatsRow>(
            esClient,
            'get_mobile_release_other_stats',
            withOtherReleaseStats(query(), releases, await statsReports()),
            rangeFilter
          )
        : [],
      runEsql<ReleaseSeriesRow>(
        esClient,
        'get_mobile_release_series',
        withReleaseSeries(query(), releases, histogram.interval),
        rangeFilter,
        timeZone
      ),
      // Before the range only: the stats query has their first document in it
      runEsql<ReleaseSeenRow>(
        esClient,
        'get_mobile_release_seen_before',
        withReleasesSeen(
          mobilePanelRangeQuery(filters, start - FIRST_SEEN_LOOKBACK_MS, start, {
            releaseSightings: true,
          }),
          releases
        ),
        releasesSeenFilter(start - FIRST_SEEN_LOOKBACK_MS, start, environment, releases)
      ),
      fetchBucketTimestamps(),
    ]);
    return { otherRows, seriesRows, seenRows, bucketTimestamps };
  };

  // The included releases are the only groups, so every query runs at once
  const fetchIncludedReleases = async (releases: string[]): Promise<ReleaseRows> => {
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

  // Excluded releases only narrow the top ones, as the query leaves them out.
  const { include: includedReleases } = partitionFilterValues(filters.filters?.release ?? []);
  const [{ statsRows, otherRows, seriesRows, seenRows, bucketTimestamps }, reports] =
    await Promise.all([
      includedReleases.length > 0 ? fetchIncludedReleases(includedReleases) : fetchTopReleases(),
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

  // The first sighting in the range, unless the release has one before it
  const seenBefore = new Set(seenRows.map(({ [RESULT_COLUMNS.release]: release }) => release));
  const markers: MobileReleaseMarker[] = sortBy(
    statsRows.flatMap(
      ({ [RESULT_COLUMNS.release]: release, [RESULT_COLUMNS.firstSeen]: firstSeen }) =>
        firstSeen && !seenBefore.has(release) ? [{ release, firstSeen: Date.parse(firstSeen) }] : []
    ),
    'firstSeen'
  );

  return { histogram, releases, series, markers };
};
