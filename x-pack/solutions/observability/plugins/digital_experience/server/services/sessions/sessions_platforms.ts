/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  MOBILE_REQUESTS_INDEX_BASE,
  MOBILE_REQUESTS_TASK_ID,
  MOBILE_REQUESTS_TASK_TYPE,
  MOBILE_REQUESTS_VERSION,
  MOBILE_SESSIONS_INDEX_BASE,
  MOBILE_SESSIONS_RECONCILE_HOURS,
  MOBILE_SESSIONS_TASK_ID,
  MOBILE_SESSIONS_TASK_TYPE,
  MOBILE_SESSIONS_VERSION,
  SESSIONS_INDEX_BASE,
  SESSIONS_MAX_SESSION_HOURS,
  SESSIONS_SYNC_DELAY_SECONDS,
  SESSIONS_TASK_ID,
  SESSIONS_TASK_TYPE,
  SESSIONS_VERSION,
} from '../../../common/sessions';
import { crashGroupDocumentId, toMobileCrashGroupDocuments } from './mobile_crash_group_documents';
import { mobileCrashGroupSummaryQuery } from './mobile_crash_group_queries';
import { mobileCrashGroupsIndexTemplate } from './mobile_crash_groups_index';
import { mobileRequestsIndexTemplate } from './mobile_requests_index';
import { mobileSessionsIndexTemplate } from './mobile_sessions_index';
import { toMobileSessionDocuments } from './mobile_summary_documents';
import {
  MOBILE_REBUILD_HOURS,
  mobileSessionEvents,
  mobileSessionRequestDurationQuery,
  mobileSessionSummaryQuery,
} from './mobile_summary_queries';
import { sessionsIndexTemplate, type SessionsIndex } from './sessions_index';
import { toSessionDocuments, type EsqlRow } from './summary_documents';
import {
  browserSessionEvents,
  sessionSummaryQuery,
  type CompanionQueryOf,
  type SessionEvents,
  type SummaryQueryOf,
  type SupplementQueryOf,
} from './summary_queries';

/**
 * What every platform's summary has: its document id is made of the session and the service, and
 * the index it goes in of the session's start. `end_time` says whether the session straddles a
 * week, so a start that moves back over the boundary leaves no copy behind.
 */
export interface SummaryDocument {
  session: { id: string };
  service: { name: string };
  start_time: string;
  end_time: string;
}

/** Configuration for bucket-count-gated reconciliation of late-arriving events. */
export interface BucketReconcileConfig {
  /** Fixed bucket width in ms (must be a whole number of seconds). */
  bucketMs: number;
  /** How far back from the checkpoint to track and probe buckets for late arrivals. */
  horizonMs: number;
  /** Minimum interval between probes when caught up and no dirty buckets remain. */
  probeIntervalMs: number;
  /** How often the recent probe recounts the newest buckets. */
  recentProbeIntervalMs: number;
  /** How far back from the newest sealed bucket the recent probe looks. */
  recentWindowMs: number;
  /** The share of its baseline a bucket must gain for the recent probe to take it. */
  recentMinGain: number;
  /** How long the recent probe may run, checked between query rounds. */
  recentBudgetMs: number;
  /**
   * How far behind now the regular pass may stop to wait for events a lagging ingest pipeline
   * still holds: it summarizes no further than the newest event Elasticsearch has.
   */
  maxIngestLagMs: number;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * The hourly probe recounts every bucket of the horizon, so how often it runs sets how many times
 * each event is counted: hourly over three hours counts it three times. The horizon exceeds the
 * interval by two hours, so an event up to about two hours late is still caught. Between hourly
 * probes, the recent one recounts the newest half hour every 10 minutes, which reflects late events
 * there in minutes for one more count of each event; it only takes a bucket that gained 1%, so
 * stragglers wait for the hourly probe.
 */
export const BROWSER_RECONCILE_CONFIG: BucketReconcileConfig = {
  bucketMs: 5 * MINUTE_MS,
  horizonMs: 3 * HOUR_MS,
  probeIntervalMs: HOUR_MS,
  recentProbeIntervalMs: 10 * MINUTE_MS,
  recentWindowMs: 30 * MINUTE_MS,
  recentMinGain: 0.01,
  recentBudgetMs: 20 * 1000,
  maxIngestLagMs: 3 * MINUTE_MS,
};

/**
 * How far behind now a platform's summaries may wait for their events: the sync delay, or the
 * ingest watermark's cap for a platform that waits for a lagging pipeline.
 */
export const sessionsWaitSecondsOf = ({
  bucketReconcile,
}: Pick<SessionsPlatform, 'bucketReconcile'>): number =>
  Math.max(SESSIONS_SYNC_DELAY_SECONDS, (bucketReconcile?.maxIngestLagMs ?? 0) / 1000);

/**
 * Where a summary goes: its document id, and the times whose weeks name its index and a stranded
 * copy's. Weekly indices hold summaries by when they start, as a session's by its start.
 */
export interface BulkPlacement {
  _id: string;
  start: string;
  end: string;
}

/** A summary to write, with where it goes. */
export interface PlacedDocument {
  document: object;
  placement: BulkPlacement;
}

/**
 * Summaries a platform writes next to its sessions' from the same batch, into weekly indices of
 * their own, which enabling creates and retention and a new version drop as they do the sessions'.
 * Each runs a summary query of its own per batch, beside the sessions', and its documents can take
 * what they share with their session from the batch's session rows.
 */
export interface SessionsCompanion extends SessionsIndex {
  /** Names the companion in logs, e.g. `crash_groups`. */
  name: string;
  summaryQuery: CompanionQueryOf;
  toPlacedDocuments: (rows: EsqlRow[], sessionRows: EsqlRow[]) => PlacedDocument[];
}

/** A companion of documents of type `T`, which `placementOf` keys and dates. */
export const sessionsCompanion = <T extends object>({
  toDocuments,
  placementOf,
  ...companion
}: Omit<SessionsCompanion, 'toPlacedDocuments'> & {
  toDocuments: (rows: EsqlRow[], sessionRows: EsqlRow[]) => T[];
  placementOf: (document: T) => BulkPlacement;
}): SessionsCompanion => ({
  ...companion,
  toPlacedDocuments: (rows, sessionRows) =>
    toDocuments(rows, sessionRows).map((document) => ({
      document,
      placement: placementOf(document),
    })),
});

/**
 * Each mobile session's crash and freeze groups, keyed by session, kind and fingerprint and stored in the
 * week of the group's first crash.
 */
export const MOBILE_CRASH_GROUPS_COMPANION = sessionsCompanion({
  name: 'crash_groups',
  indexBase: MOBILE_CRASH_GROUPS_INDEX_BASE,
  indexTemplate: mobileCrashGroupsIndexTemplate,
  summaryQuery: mobileCrashGroupSummaryQuery,
  toDocuments: toMobileCrashGroupDocuments,
  placementOf: (document) => ({
    _id: crashGroupDocumentId(document),
    start: document.first_time,
    end: document.last_time,
  }),
});

/**
 * Summaries a task of their own rolls up over fixed time windows rather than sessions, next to a
 * platform's sessions: enabling, turning off, retention and the status take them along with it.
 */
export interface SessionsRollups extends SessionsIndex {
  name: string;
  /** Names the rollups in logs, e.g. `Digital Experience mobile request rollups`. */
  label: string;
  /** The version of the rollups this Kibana builds; another one rebuilds them all. */
  version: number;
  taskType: string;
  taskId: string;
  taskTitle: string;
  taskDescription: string;
  /** How long after its time an event is still rolled up, which retention keeps past its period. */
  rebuildHours: number;
}

/** The mobile HTTP requests per minute, endpoint and connection, which the Network tab reads. */
export const MOBILE_REQUESTS_ROLLUPS: SessionsRollups = {
  name: 'mobileRequests',
  label: 'Digital Experience mobile request rollups',
  version: MOBILE_REQUESTS_VERSION,
  indexBase: MOBILE_REQUESTS_INDEX_BASE,
  indexTemplate: mobileRequestsIndexTemplate,
  taskType: MOBILE_REQUESTS_TASK_TYPE,
  taskId: MOBILE_REQUESTS_TASK_ID,
  taskTitle: 'Digital Experience mobile request rollups',
  taskDescription:
    'Rolls the mobile HTTP requests up per minute, endpoint and connection into the Digital Experience mobile requests index.',
  rebuildHours: MOBILE_SESSIONS_RECONCILE_HOURS,
};

/** A platform whose sessions a task of its own summarizes into an index of its own. */
export interface SessionsPlatform extends SessionsIndex {
  name: string;
  /** Names the platform's sessions in logs, e.g. `Digital Experience mobile sessions`. */
  label: string;
  /** The version of the summaries this Kibana builds; another one rebuilds them all. */
  version: number;
  events: SessionEvents;
  summaryQuery: SummaryQueryOf;
  /**
   * Queries with at most one row per session, by `service` and `session`, whose other columns join
   * the summary query's rows before `toDocuments`: for what one pass over the events can't count,
   * such as each request once. Read for the sessions the summary query returned. None for most
   * platforms.
   */
  supplementQueries?: readonly SupplementQueryOf[];
  toDocuments: (rows: EsqlRow[]) => SummaryDocument[];
  taskType: string;
  taskId: string;
  taskTitle: string;
  taskDescription: string;
  /** Rebuilds the recent sessions every so often, for a platform whose events arrive late. */
  reconcile: boolean;
  /** Probes fixed time buckets for late arrivals and rebuilds only stale sessions in dirty ones. */
  bucketReconcile?: BucketReconcileConfig;
  /** How far before its window a changed session is rebuilt from. */
  rebuildHours: number;
  /** Summaries written from each batch beside the sessions'; none for most platforms. */
  companions: readonly SessionsCompanion[];
  /** Rollups their own tasks build beside the sessions'; none for most platforms. */
  rollups: readonly SessionsRollups[];
}

/**
 * The platform with each summary it writes naming the Kibana that built it, so a session found
 * through another cluster can be opened where it lives. Left as it is without a public base URL
 * (`server.publicBaseUrl`), which is not always set.
 */
export const withKibanaUrl = (
  platform: SessionsPlatform,
  kibanaUrl: string | undefined
): SessionsPlatform =>
  kibanaUrl
    ? {
        ...platform,
        toDocuments: (rows) =>
          platform.toDocuments(rows).map((document) => ({ ...document, kibana_url: kibanaUrl })),
      }
    : platform;

export const BROWSER_SESSIONS_PLATFORM: SessionsPlatform = {
  name: 'browser',
  label: 'Digital Experience sessions',
  version: SESSIONS_VERSION,
  indexBase: SESSIONS_INDEX_BASE,
  indexTemplate: sessionsIndexTemplate,
  events: browserSessionEvents,
  summaryQuery: sessionSummaryQuery,
  toDocuments: toSessionDocuments,
  taskType: SESSIONS_TASK_TYPE,
  taskId: SESSIONS_TASK_ID,
  taskTitle: 'Digital Experience session summaries',
  taskDescription:
    'Summarizes the RUM sessions with new events into the Digital Experience sessions index.',
  reconcile: false,
  bucketReconcile: BROWSER_RECONCILE_CONFIG,
  rebuildHours: SESSIONS_MAX_SESSION_HOURS,
  companions: [],
  rollups: [],
};

export const MOBILE_SESSIONS_PLATFORM: SessionsPlatform = {
  name: 'mobile',
  label: 'Digital Experience mobile sessions',
  version: MOBILE_SESSIONS_VERSION,
  indexBase: MOBILE_SESSIONS_INDEX_BASE,
  indexTemplate: mobileSessionsIndexTemplate,
  events: mobileSessionEvents,
  summaryQuery: mobileSessionSummaryQuery,
  supplementQueries: [mobileSessionRequestDurationQuery],
  toDocuments: toMobileSessionDocuments,
  taskType: MOBILE_SESSIONS_TASK_TYPE,
  taskId: MOBILE_SESSIONS_TASK_ID,
  taskTitle: 'Digital Experience mobile session summaries',
  taskDescription:
    'Summarizes the EDOT Android and EDOT iOS sessions with new events into the Digital Experience mobile sessions index.',
  reconcile: true,
  rebuildHours: MOBILE_REBUILD_HOURS,
  companions: [MOBILE_CRASH_GROUPS_COMPANION],
  rollups: [MOBILE_REQUESTS_ROLLUPS],
};

export const SESSIONS_PLATFORMS: readonly SessionsPlatform[] = [
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_SESSIONS_PLATFORM,
];

/**
 * The tasks enabling schedules: platforms' summaries tasks, with their companions' indices, the
 * rollups' tasks, and whether the shared retention task. A reader sets up only what is missing or
 * has a key that no longer works; a manager sets everything up again.
 */
export interface SessionsSetUpSelection {
  platforms: readonly SessionsPlatform[];
  rollups: readonly SessionsRollups[];
  retention: boolean;
}

/** Every task of `platforms`, their rollups' and the retention task, as a manager enables them. */
export const fullSetUpOf = (
  platforms: readonly SessionsPlatform[] = SESSIONS_PLATFORMS
): SessionsSetUpSelection => ({
  platforms,
  rollups: platforms.flatMap(({ rollups }) => rollups),
  retention: true,
});

/** A selection of no task. */
export const NO_SET_UP: SessionsSetUpSelection = { platforms: [], rollups: [], retention: false };

/** Whether the selection schedules a task that writes summaries, not just the retention one. */
export const selectsSummaries = ({ platforms, rollups }: SessionsSetUpSelection): boolean =>
  platforms.length > 0 || rollups.length > 0;

/** Whether the selection schedules any task, the retention one included. */
export const selectsAnyTask = (selection: SessionsSetUpSelection): boolean =>
  selectsSummaries(selection) || selection.retention;

/** The ids of the summaries tasks the selection schedules: platforms', then rollups'. */
export const selectedTaskIdsOf = ({ platforms, rollups }: SessionsSetUpSelection): string[] => [
  ...platforms.map(({ taskId }) => taskId),
  ...rollups.map(({ taskId }) => taskId),
];

/** The indices the selection's summaries tasks write: platforms' with companions', and rollups'. */
export const selectedIndicesOf = ({
  platforms,
  rollups,
}: SessionsSetUpSelection): SessionsIndex[] => [
  ...platforms.flatMap((platform) => [platform, ...platform.companions]),
  ...rollups,
];
