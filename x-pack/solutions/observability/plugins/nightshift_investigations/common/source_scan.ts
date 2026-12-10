/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WikiEntityType } from './wiki';

/**
 * The first pass over a newly connected source: it lists what the source knows (teams, services,
 * repositories, incidents) and records it as suggestions and wiki entries for a person to review.
 *
 * Contracts (all internal, all scoped to the caller's space):
 *
 * - POST /internal/nightshift/sources/{source}/_scan  body `{ connector_id?, orgs? }`
 *     -> `{ started: boolean, status: SourceScanStatus }`. One scan per connector at a time: while
 *     one runs, it is returned with `started: false`.
 * - GET  /internal/nightshift/sources/{source}/_scan  -> `{ status: SourceScanStatus | null }`,
 *     the latest scan of any connector of that source.
 * - POST /internal/nightshift/sources/{source}/_scan/{scan_id}/_stop
 *     -> `{ status: SourceScanStatus }` with `state: 'stopped'` (404 when no such scan runs here).
 * - GET  /internal/nightshift/scans -> ListScansResponse: the latest scan per connector with its
 *     history, plus `any_running` / `any_failed_recently` for the header indicator.
 * - GET  /internal/nightshift/scans/{scan_id} -> `{ status: SourceScanStatus }`.
 * - GET  /internal/nightshift/scans/_feed?scan_ids=a,b&since=<cursor> -> ScanFeedResponse: the
 *     nodes the scans added since the cursor, for the onboarding live map. Pass `cursor` back as
 *     `since`. Empty after a server restart.
 * - GET  /internal/nightshift/learned_in?query=&limit=20 -> ListLearnedInRunsResponse (see
 *     learned_in.ts): the runs that produced wiki entries, teams or services, newest first.
 *
 * Status is saved per connector, so it survives a restart. While a scan runs its `heartbeat_at`
 * moves at least every SCAN_HEARTBEAT_MS; a running scan whose heartbeat is older than
 * SCAN_STALE_MS is reported `interrupted` (the server stopped under it).
 *
 * Every write a scan makes carries `learned_in: { kind: 'scan', id: scan_id, label, at }`, with
 * `label` as on the status (e.g. "GitHub scan · 9 Dec").
 */

export const SCAN_SOURCES = ['github', 'rootly', 'pagerduty', 'elasticsearch'] as const;
export type ScanSource = (typeof SCAN_SOURCES)[number];

/**
 * The data scan (source `elasticsearch`): learns services, where they run and what they call from
 * the cluster's own telemetry, as the person who starts it. Without `connector_id` it reads this
 * cluster: one per space, saved under this connector id. With the id of an External Elasticsearch
 * connector (`.elasticsearch`) it runs the same searches on that remote cluster through the
 * connector, saved per connector under its own id.
 */
export const DATA_SCAN_SOURCE = 'elasticsearch' as const satisfies ScanSource;
export const DATA_SCAN_CONNECTOR_ID = 'data';
export const DATA_SCAN_CONNECTOR_NAME = 'Elasticsearch data';

export const isScanSource = (value: unknown): value is ScanSource =>
  typeof value === 'string' && (SCAN_SOURCES as readonly string[]).includes(value);

/** The connector types that start a scan when they are connected. */
export const SCAN_SOURCE_BY_CONNECTOR_TYPE: Readonly<Record<string, ScanSource>> = {
  '.github': 'github',
  '.rootly': 'rootly',
  '.pagerduty_mcp': 'pagerduty',
  // An External Elasticsearch connector: the same searches as the local data scan, run on its
  // remote cluster through the connector.
  '.elasticsearch': 'elasticsearch',
};

/**
 * running: working now. done: finished. failed: an error or the time limit ended it. stopped: a
 * person stopped it. interrupted: the server stopped under it (restart), so it never finished.
 */
export type ScanState = 'running' | 'done' | 'failed' | 'stopped' | 'interrupted';

/** States after which nothing more happens to a scan. */
export const isFinishedScanState = (state: ScanState): boolean => state !== 'running';

/** A running scan writes its heartbeat at least this often. */
export const SCAN_HEARTBEAT_MS = 15 * 1000;
/** A running scan whose heartbeat is older than this is reported interrupted. */
export const SCAN_STALE_MS = 60 * 1000;
/** Scans kept per connector, the latest included. */
export const MAX_SCAN_HISTORY = 10;
/** How far back a failed or interrupted scan counts for `any_failed_recently`. */
export const SCAN_RECENT_FAILURE_MS = 24 * 60 * 60 * 1000;

/** What a scan has found so far, by kind. Every kind a source does not have stays 0. */
export interface ScanCounts {
  teams: number;
  services: number;
  /** Services found with no owner yet: the ones to nudge people about. */
  services_needing_owner: number;
  repos: number;
  incidents: number;
  escalation_policies: number;
  /** Wiki entries written or refreshed (new + updated, as the importers count them). */
  wiki_pages: number;
  /** Wiki entries this scan created. */
  wiki_entries_new: number;
  /** Wiki entries that were there and this scan changed. */
  wiki_entries_updated: number;
  /** After the scan: records linked into one found by another source (see the weave). */
  linked?: number;
  /** After the scan: new "Same as?" suggestions waiting for a person. */
  same_as_suggested?: number;
  /** After the scan: owners and contacts suggested from a linked record. */
  owners_filled?: number;
  /** After the scan: services whose owner was found in GitHub, and how many were looked up. */
  owners_found?: number;
  owners_searched?: number;
  /** After the scan: teams and services of the space found in more than one source. */
  multi_source?: number;
  /** Data scan: distinct `service.environment` values. */
  environments?: number;
  /** Data scan: distinct hosts the services run on (summed per service, an upper bound). */
  hosts?: number;
  /** Data scan: distinct destinations the services call (databases, queues, external APIs). */
  dependencies?: number;
  /** Data scan: owner hints read from team labels, as owner suggestions. */
  owner_hints?: number;
}

export const EMPTY_SCAN_COUNTS: ScanCounts = {
  teams: 0,
  services: 0,
  services_needing_owner: 0,
  repos: 0,
  incidents: 0,
  escalation_policies: 0,
  wiki_pages: 0,
  wiki_entries_new: 0,
  wiki_entries_updated: 0,
};

export interface SourceScanStatus {
  scan_id: string;
  source: ScanSource;
  connector_id: string;
  /** The connector's name when the scan started, e.g. "GitHub". */
  connector_name?: string;
  /** The Learned in label every write of the scan carries, e.g. "GitHub scan · 9 Dec". */
  label?: string;
  state: ScanState;
  counts: ScanCounts;
  /** A cap or time limit stopped the scan before it saw everything. */
  truncated: boolean;
  started_at: string;
  finished_at?: string;
  /** Last sign of life while running. */
  heartbeat_at?: string;
  /** A short, plain reason for a failed scan. Never holds a credential. */
  error?: string;
  /** What was left out and why, one short line each. */
  notes?: string[];
}

/**
 * The status as a reader should see it: a running scan with no heartbeat for SCAN_STALE_MS is
 * interrupted, finished at its last heartbeat.
 */
export const effectiveScanStatus = (
  status: SourceScanStatus,
  now: Date = new Date()
): SourceScanStatus => {
  if (status.state !== 'running') {
    return status;
  }
  const lastSign = status.heartbeat_at ?? status.started_at;
  if (now.getTime() - Date.parse(lastSign) <= SCAN_STALE_MS) {
    return status;
  }
  return {
    ...status,
    state: 'interrupted',
    finished_at: lastSign,
    error: status.error ?? 'The scan stopped when Kibana restarted. Run it again to continue.',
  };
};

/** One connector's scans: the latest first. */
export interface ConnectorScans {
  source: ScanSource;
  connector_id: string;
  connector_name?: string;
  latest: SourceScanStatus;
  /** Earlier scans, newest first (at most MAX_SCAN_HISTORY - 1). */
  history: SourceScanStatus[];
}

export interface ListScansResponse {
  connectors: ConnectorScans[];
  /** A scan is running on some connector. */
  any_running: boolean;
  /** The latest scan of some connector failed or was interrupted in the last day. */
  any_failed_recently: boolean;
}

export interface GetScanResponse {
  status: SourceScanStatus;
}

export const SCAN_FEED_NODE_KINDS = ['team', 'service', 'incident', 'wiki_entry'] as const;
export type ScanFeedNodeKind = (typeof SCAN_FEED_NODE_KINDS)[number];

/** Distinct nodes a scan's feed keeps; past it, new ones are left out (`truncated`). */
export const SCAN_FEED_MAX_NODES_PER_SCAN = 300;
/** Nodes one feed call returns. */
export const SCAN_FEED_PAGE_SIZE = 100;

/**
 * Something a scan added or saw, for the live map. The same team or service record is one node
 * (`team:<slug>`, `service:<name>`), whichever scans and sources found it.
 */
export interface ScanFeedNode {
  /** `team:<slug>`, `service:<name>`, `incident:<wiki page id>` or `wiki:<wiki page id>`. */
  id: string;
  kind: ScanFeedNodeKind;
  name: string;
  /** The first source that found it (github, rootly, pagerduty). */
  source: ScanSource;
  /** Every source that found it. */
  sources: ScanSource[];
  /** The first scan that found it. */
  scan_id: string;
  scan_ids: string[];
  /** A service's owner, as a team node id (`team:<slug>`). */
  owner_team_id?: string;
  /** Services linked to it, as node ids. */
  service_ids?: string[];
  /** Teams linked to it, as node ids. */
  team_ids?: string[];
  /** A wiki page's own type (runbook, postmortem, alert...): what the map shows it as. */
  entity_type?: WikiEntityType;
  /**
   * What a service calls (from traces): `service:<name>` for a service in the data, otherwise
   * `dependency:<destination>` (a database, queue or external API, with no record of its own).
   */
  depends_on?: string[];
}

export interface ScanFeedResponse {
  nodes: ScanFeedNode[];
  /** Pass back as `since` for what comes next. */
  cursor: string;
  /** More nodes are waiting past this page: call again at once. */
  has_more: boolean;
  /** The scans asked for, with their saved counts (state `interrupted` when stale). */
  scans: Array<
    Pick<SourceScanStatus, 'scan_id' | 'source' | 'connector_id' | 'state' | 'counts' | 'truncated'>
  >;
  /** A scan found more than its feed keeps. */
  truncated: boolean;
}

/**
 * POST /internal/nightshift/sources/{source}/_check  body `{ connector_id }` -> CheckSourceResponse.
 * One small read-only request with the connector's own credentials, to tell a rejected key apart
 * before a scan is started. `auth_failed`: the source answered 401 or 403 (`hint` says what to
 * check). `unreachable`: no answer in time or a server error: the caller should go on and scan.
 * Never carries a credential.
 */
export type CheckSourceResult = 'ok' | 'auth_failed' | 'unreachable';

export interface CheckSourceResponse {
  result: CheckSourceResult;
  /** The HTTP status the source answered with, when it did. */
  status?: number;
  /** A plain, specific next step. Only with `auth_failed`. */
  hint?: string;
}
