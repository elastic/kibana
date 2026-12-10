/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  MOBILE_SESSIONS_INDEX_BASE,
  MOBILE_SESSIONS_TASK_ID,
  MOBILE_SESSIONS_TASK_TYPE,
  MOBILE_SESSIONS_VERSION,
  SESSIONS_INDEX_BASE,
  SESSIONS_MAX_SESSION_HOURS,
  SESSIONS_TASK_ID,
  SESSIONS_TASK_TYPE,
  SESSIONS_VERSION,
} from '../../../common/sessions';
import { crashGroupDocumentId, toMobileCrashGroupDocuments } from './mobile_crash_group_documents';
import { mobileCrashGroupSummaryQuery } from './mobile_crash_group_queries';
import { mobileCrashGroupsIndexTemplate } from './mobile_crash_groups_index';
import { mobileSessionsIndexTemplate } from './mobile_sessions_index';
import { toMobileSessionDocuments } from './mobile_summary_documents';
import {
  MOBILE_REBUILD_HOURS,
  mobileSessionEvents,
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
 * Each runs a summary query of its own per batch, beside the sessions'.
 */
export interface SessionsCompanion extends SessionsIndex {
  /** Names the companion in logs, e.g. `crash_groups`. */
  name: string;
  summaryQuery: CompanionQueryOf;
  toPlacedDocuments: (rows: EsqlRow[]) => PlacedDocument[];
}

/** A companion of documents of type `T`, which `placementOf` keys and dates. */
export const sessionsCompanion = <T extends object>({
  toDocuments,
  placementOf,
  ...companion
}: Omit<SessionsCompanion, 'toPlacedDocuments'> & {
  toDocuments: (rows: EsqlRow[]) => T[];
  placementOf: (document: T) => BulkPlacement;
}): SessionsCompanion => ({
  ...companion,
  toPlacedDocuments: (rows) =>
    toDocuments(rows).map((document) => ({ document, placement: placementOf(document) })),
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

/** A platform whose sessions a task of its own summarizes into an index of its own. */
export interface SessionsPlatform extends SessionsIndex {
  name: string;
  /** Names the platform's sessions in logs, e.g. `Digital Experience mobile sessions`. */
  label: string;
  /** The version of the summaries this Kibana builds; another one rebuilds them all. */
  version: number;
  events: SessionEvents;
  summaryQuery: SummaryQueryOf;
  toDocuments: (rows: EsqlRow[]) => SummaryDocument[];
  taskType: string;
  taskId: string;
  taskTitle: string;
  taskDescription: string;
  /** Rebuilds the recent sessions every so often, for a platform whose events arrive late. */
  reconcile: boolean;
  /** How far before its window a changed session is rebuilt from. */
  rebuildHours: number;
  /** Summaries written from each batch beside the sessions'; none for most platforms. */
  companions: readonly SessionsCompanion[];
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
  rebuildHours: SESSIONS_MAX_SESSION_HOURS,
  companions: [],
};

export const MOBILE_SESSIONS_PLATFORM: SessionsPlatform = {
  name: 'mobile',
  label: 'Digital Experience mobile sessions',
  version: MOBILE_SESSIONS_VERSION,
  indexBase: MOBILE_SESSIONS_INDEX_BASE,
  indexTemplate: mobileSessionsIndexTemplate,
  events: mobileSessionEvents,
  summaryQuery: mobileSessionSummaryQuery,
  toDocuments: toMobileSessionDocuments,
  taskType: MOBILE_SESSIONS_TASK_TYPE,
  taskId: MOBILE_SESSIONS_TASK_ID,
  taskTitle: 'Digital Experience mobile session summaries',
  taskDescription:
    'Summarizes the EDOT Android and EDOT iOS sessions with new events into the Digital Experience mobile sessions index.',
  reconcile: true,
  rebuildHours: MOBILE_REBUILD_HOURS,
  companions: [MOBILE_CRASH_GROUPS_COMPANION],
};

export const SESSIONS_PLATFORMS: readonly SessionsPlatform[] = [
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_SESSIONS_PLATFORM,
];
