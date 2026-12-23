/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { sumBy } from 'lodash';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import {
  CRASH_BREAKDOWN_TOP,
  CRASH_DELAY_MS,
  sessionCrashEvents,
  withCrashFingerprint,
  withCrashGroup,
  withLatestCrash,
  withStoredCrashGroup,
  type CrashBreakdownName,
  type CrashBreakdownRow,
  type CrashGroupKind,
  type LatestCrashRow,
} from '../../../../common/mobile/crash_groups';
import {
  clusterOfIndex,
  indicesOfSession,
  type DigitalExperienceIndices,
} from '../../../../common/indices';
import { canBeComputedFingerprint } from '../../../../common/mobile/crash_fingerprint';
import { MOBILE_FIELDS, RESULT_COLUMNS, resultColumn } from '../../../../common/mobile/fields';
import type { MobilePanelFilters } from '../../../../common/mobile/filters';
import {
  SESSION_EVENTS_BEFORE_CRASH,
  sessionEventsBefore,
  type SessionEventRow,
} from '../../../../common/mobile/session_events';
import { SESSIONS_MAX_SESSION_MS, type SessionTimelineEvent } from '../../../../common/sessions';
import type {
  CrashBreakdown,
  MobileCrash,
  MobileCrashGroupDetailResponse,
} from '../../../../common/types/mobile';
import { runEsql, timeFilter } from '../../../lib/esql';
import {
  SUMMARY_INDEX_FIELD,
  mobileCrashGroupBreakdownQuery,
  mobileCrashGroupsScopeQuery,
  mobileLatestCrashGroupSummaryQuery,
} from '../../../lib/mobile/summary_queries';

export interface GetCrashGroupParams {
  esClient: TracedElasticsearchClient;
  /** The summaries and logs the group is read from, remote clusters' included. */
  indices: DigitalExperienceIndices;
  filters: MobilePanelFilters;
  fingerprint: string;
  start: number;
  end: number;
  environment?: string;
  /** Crashes by default. */
  kind?: CrashGroupKind;
}

interface LatestSummaryRow {
  [RESULT_COLUMNS.sessionId]: string;
  [RESULT_COLUMNS.lastSeen]: string;
  /** The index of the summary, `eu-west:...` when the session lives on another cluster. */
  [SUMMARY_INDEX_FIELD]?: string;
}

/** The group's latest crash in one session, without fingerprinting a key only a stored one can be. */
const latestCrashQuery = (
  indices: DigitalExperienceIndices,
  session: { serviceName: string; sessionId: string },
  fingerprint: string,
  kind: CrashGroupKind,
  lastTime: number
): ComposerQuery => {
  const crashes = sessionCrashEvents(session, indices, kind);
  const group = canBeComputedFingerprint(fingerprint)
    ? withCrashGroup(withCrashFingerprint(crashes), fingerprint)
    : withStoredCrashGroup(crashes, fingerprint);
  // Not a newer crash of the session that no summary has yet; the summary keeps milliseconds only
  return withLatestCrash(
    group.pipe`WHERE ${resultColumn('crashTime')} < TO_DATETIME(${{
      crashTimeEnd: new Date(lastTime + 1).toISOString(),
    }})`
  );
};

const toBreakdown = (rows: CrashBreakdownRow[]): CrashBreakdown => {
  const top = rows
    // A missing or empty value is counted in "Other", not shown as a blank one.
    .filter((row) => row[RESULT_COLUMNS.value] != null && row[RESULT_COLUMNS.value] !== '')
    .slice(0, CRASH_BREAKDOWN_TOP)
    .map((row) => ({ key: String(row[RESULT_COLUMNS.value]), count: row[RESULT_COLUMNS.count] }));
  const total = rows[0]?.[RESULT_COLUMNS.total] ?? 0;
  return { top, other: total - sumBy(top, ({ count }) => count) };
};

const toCrash = (row: LatestCrashRow): MobileCrash => ({
  time: row[RESULT_COLUMNS.crashTime],
  reportedAt: row[RESULT_COLUMNS.reportedAt],
  type: row[RESULT_COLUMNS.exceptionType] ?? null,
  message: row[RESULT_COLUMNS.message] ?? null,
  stacktrace: row[RESULT_COLUMNS.stacktrace] ?? null,
  release: row[RESULT_COLUMNS.release] ?? null,
  osVersion: row[RESULT_COLUMNS.osVersion] ?? null,
  deviceModel: row[RESULT_COLUMNS.deviceModel] ?? null,
  sessionId: row[RESULT_COLUMNS.sessionId] ?? null,
  durationMs: row[RESULT_COLUMNS.durationMs] ?? null,
  thresholdMs: row[RESULT_COLUMNS.threshold] ?? null,
  fatal: row[RESULT_COLUMNS.fatal] ?? null,
});

/** A session event as the browser's timeline has it, offset from the first one listed. */
const toTimelineEvent = (row: SessionEventRow, firstMs: number): SessionTimelineEvent => ({
  kind: row[RESULT_COLUMNS.eventKind],
  name: row[RESULT_COLUMNS.name],
  timestamp: row['@timestamp'],
  offsetMs: Math.max(0, Date.parse(row['@timestamp']) - firstMs),
  page: row[RESULT_COLUMNS.page] ?? null,
  detail: row[RESULT_COLUMNS.detail] ?? null,
  // A browser's rage clicks; mobile taps are listed one by one.
  clickCount: null,
  stacktrace: row[RESULT_COLUMNS.stacktrace] ?? null,
  traceId: row[MOBILE_FIELDS.traceId] ?? null,
  spanId: row[MOBILE_FIELDS.spanId] ?? null,
  statusCode: row[RESULT_COLUMNS.statusCode] ?? null,
  durationMs: row[RESULT_COLUMNS.durationMs] ?? null,
});

/** The session events before a crash, oldest first. */
const getEventsBefore = async (
  esClient: TracedElasticsearchClient,
  indices: DigitalExperienceIndices,
  serviceName: string,
  { sessionId, time }: MobileCrash
): Promise<SessionTimelineEvent[]> => {
  if (!sessionId) {
    return [];
  }
  const crashMs = Date.parse(time);
  const rows = await runEsql<SessionEventRow>(
    esClient,
    'get_mobile_crash_session_events',
    sessionEventsBefore({
      serviceName,
      sessionId,
      before: time,
      limit: SESSION_EVENTS_BEFORE_CRASH,
      indices,
    }),
    timeFilter(crashMs - SESSIONS_MAX_SESSION_MS, crashMs, undefined)
  );
  const oldestFirst = [...rows].reverse();
  const firstMs = oldestFirst.length > 0 ? Date.parse(oldestFirst[0]['@timestamp']) : 0;
  return oldestFirst.map((row) => toTimelineEvent(row, firstMs));
};

/**
 * A crash group's detail in the range and filters: its crashes by release, OS version and device
 * model from its crash group summaries, its latest crash, and what that crash's session did before
 * it. The summaries locate the latest crash's session and time, so its record and events are read
 * for that one session.
 */
export const getCrashGroup = async ({
  esClient,
  indices,
  filters,
  fingerprint,
  start,
  end,
  environment,
  kind = 'crashes',
}: GetCrashGroupParams): Promise<Omit<MobileCrashGroupDetailResponse, 'isPartial'>> => {
  const { serviceName } = filters;
  const scope = mobileCrashGroupsScopeQuery({
    ...filters,
    environment,
    start,
    end,
    kind,
  });
  const breakdown = (name: CrashBreakdownName) =>
    runEsql<CrashBreakdownRow>(
      esClient,
      `get_mobile_crash_group_${name}`,
      mobileCrashGroupBreakdownQuery(indices, fingerprint, name, { start, end }),
      scope
    ).then(toBreakdown);

  const [[latest], releases, osVersions, deviceModels] = await Promise.all([
    runEsql<LatestSummaryRow>(
      esClient,
      'get_mobile_crash_group_latest_summary',
      mobileLatestCrashGroupSummaryQuery(indices, fingerprint, { start, end }),
      scope
    ),
    breakdown('releases'),
    breakdown('osVersions'),
    breakdown('deviceModels'),
  ]);
  const breakdowns = { releases, osVersions, deviceModels };
  if (!latest) {
    return { latestCrash: null, ...breakdowns, beforeCrash: [] };
  }

  // The session lives on the cluster its summary was found on: its records and events are read
  // there alone, so another cluster being down, or older, does not fail the detail.
  const summaryIndex = latest[SUMMARY_INDEX_FIELD];
  const cluster = summaryIndex ? clusterOfIndex(summaryIndex) : undefined;
  const sessionIndices = indicesOfSession(indices, cluster);
  // A crash is sent at most `CRASH_DELAY_MS` after it happened; the window's end is exclusive.
  const lastTime = Date.parse(latest[RESULT_COLUMNS.lastSeen]);
  const [row] = await runEsql<LatestCrashRow>(
    esClient,
    'get_mobile_crash_group_latest',
    latestCrashQuery(
      sessionIndices,
      { serviceName, sessionId: latest[RESULT_COLUMNS.sessionId] },
      fingerprint,
      kind,
      lastTime
    ),
    timeFilter(lastTime, lastTime + CRASH_DELAY_MS + 1, undefined)
  );
  if (!row) {
    return { latestCrash: null, ...breakdowns, beforeCrash: [] };
  }
  const latestCrash: MobileCrash = {
    ...toCrash(row),
    ...(cluster ? { cluster } : {}),
  };
  const beforeCrash = await getEventsBefore(esClient, sessionIndices, serviceName, latestCrash);
  return { latestCrash, ...breakdowns, beforeCrash };
};
