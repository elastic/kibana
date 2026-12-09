/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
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
};

export const SESSIONS_PLATFORMS: readonly SessionsPlatform[] = [
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_SESSIONS_PLATFORM,
];
