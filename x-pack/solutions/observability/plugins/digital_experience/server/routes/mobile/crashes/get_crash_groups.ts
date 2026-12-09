/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { castArray, omit } from 'lodash';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import {
  crashScanEnd,
  CRASH_NEW_LOOKBACK_DAYS,
  SENT_LATE_DELAY_MS,
  crashEvents,
  withCrashFingerprint,
  withCrashGroupHistory,
  withCrashGroupStats,
  withCrashOsCounts,
  withCrashReleaseCounts,
  withCrashTypes,
  withReleaseSightings,
  type CrashGroupHistoryRow,
  type CrashGroupKind,
  type CrashGroupRow,
  type CrashOsRow,
  type CrashReleaseRow,
} from '../../../../common/mobile/crash_groups';
import { mobileDocuments } from '../../../../common/mobile/documents';
import { RESULT_COLUMNS, resultColumn } from '../../../../common/mobile/fields';
import { mobilePanelQuery, type MobilePanelFilters } from '../../../../common/mobile/filters';
import type { FacetBucket } from '../../../../common/sessions';
import type { MobileCrashGroup, MobileCrashGroupsResponse } from '../../../../common/types/mobile';
import { runEsql, timeFilter } from '../../../lib/esql';
import { withEnvironmentCounts, withLatestReleases } from '../../../lib/mobile/queries';
import { toEnvironments, toOsName, toRelease, type EnvironmentRow } from '../../../lib/mobile/rows';

const DAY_MS = 24 * 60 * 60 * 1000;

interface LatestReleaseRow {
  [RESULT_COLUMNS.latestRelease]?: string | null;
}

export interface GetCrashGroupsParams {
  esClient: TracedElasticsearchClient;
  indices: DigitalExperienceIndices;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** Crashes by default. */
  kind?: CrashGroupKind;
}

const toCrashGroup = (
  row: CrashGroupRow,
  history: CrashGroupHistoryRow | undefined,
  newInRelease: string | null
): MobileCrashGroup => ({
  fingerprint: row[RESULT_COLUMNS.fingerprint],
  type: row[RESULT_COLUMNS.exceptionType] ?? null,
  message: row[RESULT_COLUMNS.message] ?? null,
  topFrame: row[RESULT_COLUMNS.topFrame] || null,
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
 * An application's crash groups in the range, the most affected users first. Each group's first
 * crash is looked for in the lookback, and the group is marked new when only the newest release
 * crashed that way in it, whatever the release filter. Groups of EDOT iOS reports are never marked
 * new: their fingerprint changes with every build.
 */
export const getCrashGroups = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  kind,
}: GetCrashGroupsParams): Promise<MobileCrashGroup[]> => {
  const rows = await runEsql<CrashGroupRow>(
    esClient,
    'get_mobile_crash_groups',
    withCrashGroupStats(
      withCrashFingerprint(crashEvents({ ...filters, start, end, indices }, { kind })),
      kind
    ),
    timeFilter(start, crashScanEnd(end, kind), environment)
  );
  if (rows.length === 0) {
    return [];
  }

  // A group the newest release brought can't be told apart on that release alone.
  const allReleases = omit(filters, 'release');
  // The whole range too, so a group the range shows on an older release is never new.
  const lookbackStart = Math.min(start, end - CRASH_NEW_LOOKBACK_DAYS * DAY_MS);
  const lookbackCrashes = crashEvents(
    { ...allReleases, start: lookbackStart, end, indices },
    { includeSentLate: true, kind }
  );
  // Only the crashes that can be in the listed groups are fingerprinted, over 30 days, unless a
  // group has a stored fingerprint: its type need not be its computed crashes'.
  const hasStoredFingerprints = rows.some((row) => row[RESULT_COLUMNS.storedFingerprints]);
  const historyRows = await runEsql<CrashGroupHistoryRow>(
    esClient,
    'get_mobile_crash_group_history',
    withCrashGroupHistory(
      withCrashFingerprint(
        hasStoredFingerprints
          ? lookbackCrashes
          : withCrashTypes(
              lookbackCrashes,
              rows.map((row) => row[RESULT_COLUMNS.exceptionType] ?? null)
            )
      ),
      rows.map((row) => row[RESULT_COLUMNS.fingerprint])
    ),
    timeFilter(lookbackStart, crashScanEnd(end, kind, SENT_LATE_DELAY_MS), environment)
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
    return !row[RESULT_COLUMNS.iosReports] &&
      !history?.[RESULT_COLUMNS.iosReports] &&
      !history?.[RESULT_COLUMNS.unversioned] &&
      releases.length === 1
      ? releases[0]
      : null;
  };

  // The newest release reads 30 days of every document, so only when a group can be new. A crash
  // sent after the range can be on a release it first shows, whatever `kind` groups, the next
  // day's sessions never.
  const [latest] = rows.some((row) => onlyReleaseOf(row) !== null)
    ? await runEsql<LatestReleaseRow>(
        esClient,
        'get_mobile_latest_release',
        withLatestReleases(
          withReleaseSightings(mobilePanelQuery(allReleases, mobileDocuments({ indices })), end),
          resultColumn('releaseSeenAt')
        ),
        timeFilter(lookbackStart, crashScanEnd(end), environment)
      )
    : [];
  const latestRelease = latest?.[RESULT_COLUMNS.latestRelease] ?? null;
  return rows.map((row) => {
    const isNew = latestRelease !== null && onlyReleaseOf(row) === latestRelease;
    return toCrashGroup(
      row,
      historyByFingerprint.get(row[RESULT_COLUMNS.fingerprint]),
      isNew ? latestRelease : null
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
  kind,
}: GetCrashGroupsParams): Promise<FacetBucket[]> => {
  const rows = await runEsql<CrashReleaseRow>(
    esClient,
    'get_mobile_crash_releases',
    withCrashReleaseCounts(
      crashEvents({ ...omit(filters, 'release'), start, end, indices }, { kind })
    ),
    timeFilter(start, crashScanEnd(end, kind), environment)
  );
  return rows.flatMap((row) => {
    const release = toRelease(row[RESULT_COLUMNS.release]);
    return release ? [{ key: release, count: row[RESULT_COLUMNS.events] }] : [];
  });
};

/**
 * The OS names and environments that crashed in the range: the OS names on any release, with their
 * crashes as the release picker counts them, and the environments whatever the environment filter.
 * From the crashes, so a crash sent after the range, maybe the only telemetry of its OS or
 * environment, can still be picked.
 */
export const getCrashFilterOptions = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  kind,
}: GetCrashGroupsParams): Promise<Pick<MobileCrashGroupsResponse, 'osNames' | 'environments'>> => {
  const application = { serviceName: filters.serviceName, start, end, indices };
  const [osRows, environmentRows] = await Promise.all([
    runEsql<CrashOsRow>(
      esClient,
      'get_mobile_crash_os_names',
      withCrashOsCounts(crashEvents(application, { kind })),
      timeFilter(start, crashScanEnd(end, kind), environment)
    ),
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_crash_environments',
      withEnvironmentCounts(crashEvents(application, { kind })),
      timeFilter(start, crashScanEnd(end, kind), undefined)
    ),
  ]);
  const osNames = osRows.flatMap((row) => {
    const osName = toOsName(row[RESULT_COLUMNS.osName]);
    return osName ? [{ key: osName, count: row[RESULT_COLUMNS.events] }] : [];
  });
  return { osNames, environments: toEnvironments(environmentRows) };
};
