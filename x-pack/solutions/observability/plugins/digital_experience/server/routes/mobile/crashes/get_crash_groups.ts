/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { castArray } from 'lodash';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import {
  CRASH_DELAY_MS,
  CRASH_NEW_LOOKBACK_DAYS,
  crashGroupLabelsQuery,
  type CrashGroupHistoryRow,
  type CrashGroupLabelsRow,
  type CrashGroupKind,
  type CrashGroupRow,
  type CrashOsRow,
  type CrashReleaseRow,
} from '../../../../common/mobile/crash_groups';
import { RESULT_COLUMNS } from '../../../../common/mobile/fields';
import type { MobilePanelFilters } from '../../../../common/mobile/filters';
import type { FacetBucket } from '../../../../common/sessions';
import type { MobileCrashGroup, MobileCrashGroupsResponse } from '../../../../common/types/mobile';
import { runEsql, timeFilter } from '../../../lib/esql';
import { toEnvironments, toOsName, toRelease, type EnvironmentRow } from '../../../lib/mobile/rows';
import {
  mobileCrashGroupHistoryQuery,
  mobileCrashGroupsQuery,
  mobileCrashGroupsScopeQuery,
  mobileCrashOsNamesQuery,
  mobileCrashReleasesQuery,
  mobileCrashGroupSummaries,
  mobileEnvironmentsQuery,
  mobileLatestReleasesQuery,
  mobileSummariesScopeQuery,
} from '../../../lib/mobile/summary_queries';

const DAY_MS = 24 * 60 * 60 * 1000;

interface LatestReleaseRow {
  [RESULT_COLUMNS.latestRelease]?: string | null;
}

export interface GetCrashGroupsParams {
  esClient: TracedElasticsearchClient;
  /** The summaries and logs the groups are read from, remote clusters' included. */
  indices: DigitalExperienceIndices;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** Crashes by default. */
  kind?: CrashGroupKind;
}

export interface GetCrashGroupsListParams extends GetCrashGroupsParams {
  /** Since when the summaries hold every session, null when unknown: "New in" needs the lookback's. */
  summariesFrom: number | null;
}

const toCrashGroup = (
  row: CrashGroupRow,
  labels: CrashGroupLabelsRow | undefined,
  history: CrashGroupHistoryRow | undefined,
  newInRelease: string | null,
  kind: CrashGroupKind
): MobileCrashGroup => ({
  fingerprint: row[RESULT_COLUMNS.fingerprint],
  type: row[RESULT_COLUMNS.exceptionType] ?? null,
  message: labels?.[RESULT_COLUMNS.message] ?? null,
  // A crash's message says what happened; a freeze's only how long it lasted.
  topFrame: kind === 'freezes' ? labels?.[RESULT_COLUMNS.topFrame] || null : null,
  users: row[RESULT_COLUMNS.users],
  events: row[RESULT_COLUMNS.events],
  sessions: row[RESULT_COLUMNS.sessions],
  // The lookback reaches at least as far back as the range, on every release.
  firstSeen: history
    ? {
        time: history[RESULT_COLUMNS.firstSeen],
        release: history[RESULT_COLUMNS.firstRelease] ?? null,
      }
    : { time: row[RESULT_COLUMNS.firstSeen], release: row[RESULT_COLUMNS.firstRelease] ?? null },
  lastSeen: {
    time: row[RESULT_COLUMNS.lastSeen],
    release: row[RESULT_COLUMNS.lastRelease] ?? null,
  },
  newInRelease,
});

/**
 * An application's crash groups in the range from the crash group summaries, the most affected
 * users first. Each group's first crash is looked for in the lookback, and the group is marked new
 * when only the newest release crashed that way in it, whatever the release filter. Groups of EDOT
 * iOS reports are never marked new: their fingerprint changes with every build.
 */
export const getCrashGroups = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  kind = 'crashes',
  summariesFrom,
}: GetCrashGroupsListParams): Promise<MobileCrashGroup[]> => {
  const { serviceName, osName, release } = filters;
  const rows = await runEsql<CrashGroupRow>(
    esClient,
    'get_mobile_crash_groups',
    mobileCrashGroupsQuery(indices, { start, end }),
    mobileCrashGroupsScopeQuery({ serviceName, osName, release, environment, start, end, kind })
  );
  if (rows.length === 0) {
    return [];
  }

  // The whole range too, so a group the range shows on an older release is never new.
  const lookbackStart = Math.min(start, end - CRASH_NEW_LOOKBACK_DAYS * DAY_MS);
  const fingerprints = rows.map((row) => row[RESULT_COLUMNS.fingerprint]);
  const lastTimes = rows.map((row) => Date.parse(row[RESULT_COLUMNS.lastSeen]));
  // Each group's latest crash, a crash sent at most `CRASH_DELAY_MS` after it happened.
  const latestCrashes = rows.flatMap((row, index) => {
    const sessionId = row[RESULT_COLUMNS.sessionId];
    return sessionId
      ? [{ fingerprint: row[RESULT_COLUMNS.fingerprint], sessionId, lastTime: lastTimes[index] }]
      : [];
  });
  const latestTimes = latestCrashes.map(({ lastTime }) => lastTime);
  const sendDelay = kind === 'freezes' ? 0 : CRASH_DELAY_MS;
  const labelRows =
    latestCrashes.length > 0
      ? runEsql<CrashGroupLabelsRow>(
          esClient,
          'get_mobile_crash_group_labels',
          crashGroupLabelsQuery({ indices, serviceName, groups: latestCrashes, kind }),
          timeFilter(Math.min(...latestTimes), Math.max(...latestTimes) + sendDelay + 1, undefined)
        )
      : Promise.resolve([]);
  // Without the whole lookback, an older release's crashes of a group could be gone, not absent.
  const hasHistory = summariesFrom !== null && summariesFrom <= lookbackStart;

  const readHistory = async () => {
    // A group the newest release brought can't be told apart on that release alone.
    const historyRows = await runEsql<CrashGroupHistoryRow>(
      esClient,
      'get_mobile_crash_group_history',
      mobileCrashGroupHistoryQuery(indices, fingerprints, { start: lookbackStart, end }),
      mobileCrashGroupsScopeQuery({
        serviceName,
        osName,
        environment,
        start: lookbackStart,
        end,
        kind,
      })
    );
    const historyByFingerprint = new Map(
      historyRows.map((row) => [row[RESULT_COLUMNS.fingerprint], row])
    );
    // The one release a group crashed on in the lookback, when it can be new: an EDOT iOS report's
    // fingerprint has offsets that change with every build, so each build's crashes would look new
    // (#75), and a crash without a release could have been on an older one.
    const onlyReleaseOf = (row: CrashGroupRow): string | null => {
      const history = historyByFingerprint.get(row[RESULT_COLUMNS.fingerprint]);
      const releases = castArray(history?.[RESULT_COLUMNS.releases] ?? []);
      return hasHistory &&
        !row[RESULT_COLUMNS.iosReports] &&
        !history?.[RESULT_COLUMNS.iosReports] &&
        !history?.[RESULT_COLUMNS.unversioned] &&
        releases.length === 1
        ? releases[0]
        : null;
    };
    // The newest release reads the lookback's sessions, so only when a group can be new.
    const [latest] = rows.some((row) => onlyReleaseOf(row) !== null)
      ? await runEsql<LatestReleaseRow>(
          esClient,
          'get_mobile_latest_release',
          mobileLatestReleasesQuery(indices, 1),
          mobileSummariesScopeQuery({
            serviceName,
            osName,
            environment,
            start: lookbackStart,
            end,
            overlap: false,
          })
        )
      : [];
    return {
      historyByFingerprint,
      onlyReleaseOf,
      latestRelease: latest?.[RESULT_COLUMNS.latestRelease] ?? null,
    };
  };

  // The labels only need the groups, so they load while the history and the newest release do.
  const [{ historyByFingerprint, onlyReleaseOf, latestRelease }, labels] = await Promise.all([
    readHistory(),
    labelRows,
  ]);
  const labelsByFingerprint = new Map(labels.map((row) => [row[RESULT_COLUMNS.fingerprint], row]));
  return rows.map((row) => {
    const isNew = latestRelease !== null && onlyReleaseOf(row) === latestRelease;
    return toCrashGroup(
      row,
      labelsByFingerprint.get(row[RESULT_COLUMNS.fingerprint]),
      historyByFingerprint.get(row[RESULT_COLUMNS.fingerprint]),
      isNew ? latestRelease : null,
      kind
    );
  });
};

/**
 * The releases that crashed in the range, whatever the release filter, most crashes first: what
 * the Crashes tab's release picker lists, as its filter is on the release that crashed.
 */
export const getCrashReleases = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  kind = 'crashes',
}: GetCrashGroupsParams): Promise<FacetBucket[]> => {
  const { serviceName, osName } = filters;
  const rows = await runEsql<CrashReleaseRow>(
    esClient,
    'get_mobile_crash_releases',
    mobileCrashReleasesQuery(indices, { start, end }),
    mobileCrashGroupsScopeQuery({ serviceName, osName, environment, start, end, kind })
  );
  return rows.flatMap((row) => {
    const release = toRelease(row[RESULT_COLUMNS.release]);
    return release ? [{ key: release, count: row[RESULT_COLUMNS.events] }] : [];
  });
};

/**
 * The OS names and environments that crashed in the range: the OS names on any release, with their
 * crashes as the release picker counts them, and the environments whatever the environment filter.
 */
export const getCrashFilterOptions = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  kind = 'crashes',
}: GetCrashGroupsParams): Promise<Pick<MobileCrashGroupsResponse, 'osNames' | 'environments'>> => {
  const { serviceName } = filters;
  const scope = { serviceName, start, end, kind };
  const [osRows, environmentRows] = await Promise.all([
    runEsql<CrashOsRow>(
      esClient,
      'get_mobile_crash_os_names',
      mobileCrashOsNamesQuery(indices, { start, end }),
      mobileCrashGroupsScopeQuery({ ...scope, environment })
    ),
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_crash_environments',
      mobileEnvironmentsQuery(mobileCrashGroupSummaries(indices)),
      mobileCrashGroupsScopeQuery(scope)
    ),
  ]);
  const osNames = osRows.flatMap((row) => {
    const osName = toOsName(row[RESULT_COLUMNS.osName]);
    return osName ? [{ key: osName, count: row[RESULT_COLUMNS.events] }] : [];
  });
  return { osNames, environments: toEnvironments(environmentRows) };
};
