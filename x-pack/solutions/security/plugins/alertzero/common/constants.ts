/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  API_VERSIONS,
  INTERNAL_API_ACCESS,
  ALERTZERO_APP_ID,
  ALERTZERO_APP_PATH,
  ALERTZERO_FEATURE_ID,
  ALERTZERO_INTERNAL_URL,
  ALERTZERO_PLUGIN_NAME,
  ALERTZERO_THIN_AGENT_ID,
  ALERTZERO_WATCHES_URL,
  ALERTZERO_WATCH_URL_TEMPLATE,
  buildWatchUrl,
  SYSTEM_SECURITY_WATCH_IDS,
  HUNT_INTERNAL_ROUTE_BASE,
  HUNT_INDEX_SCOPE_URL,
  HUNT_WORKER_INDEX_COVERAGE_URL,
  CANDIDATES_URL,
  HUNT_COORDINATOR_URL,
  FIND_OR_CREATE_INVESTIGATION_URL,
  WRITE_HUNT_EVIDENCE_URL,
} from '@kbn/alertzero-common';
import { HUNT_INTERNAL_ROUTE_BASE as HUNT_BASE } from '@kbn/alertzero-common';

/** API privilege for read-only AlertZero internal routes. */
export const ALERTZERO_API_PRIVILEGE_READ = 'alertzero_read' as const;

/**
 * API privilege for AlertZero internal routes that mutate state. Only granted by the `all` feature
 * privilege. Settings writes (autonomy, schedule, extras) are authorized by this privilege alone.
 * Enable/disable also requires Workflows `update` and `managed:update` (see the worker PATCH route).
 */
export const ALERTZERO_API_PRIVILEGE_WRITE = 'alertzero_write' as const;

/** Owner id registered for all AlertZero managed workflow definitions. */
export const ALERTZERO_MANAGED_WORKFLOW_OWNER_ID = 'alertzero' as const;

/**
 * Single source of truth for the Hunt Watch attachment type ids, used by the server
 * attachment definitions, the client attachment UI definitions, and their tests.
 */
export const ALERTZERO_ATTACHMENT_TYPES = {
  threat: 'security.threat',
  significantSecurityEvent: 'security.significant_security_event',
  /** Hidden start+poll handoff; server-registered only. */
  huntCoordinatorResult: 'security.hunt_coordinator_result',
  /** The durable record of a Hunt Library session on an Investigation. */
  huntSession: 'security.hunt_session',
} as const;

/** Prefix for `hunt-coordinator-result-{runId}`; the route returns the full id. */
export const HUNT_COORDINATOR_RESULT_ATTACHMENT_ID_PREFIX = 'hunt-coordinator-result-' as const;

export const buildHuntCoordinatorResultAttachmentId = (runId: string): string =>
  `${HUNT_COORDINATOR_RESULT_ATTACHMENT_ID_PREFIX}${runId}`;

// --- Hunt services ---
// HUNT_INTERNAL_ROUTE_BASE, HUNT_INDEX_SCOPE_URL, and CANDIDATES_URL are re-exported from
// @kbn/alertzero-common above, not redefined here — see that package's constants.ts.

/** Reports index the hunt services read candidates from and write feedback to. */
export const HUNT_REPORTS_INDEX = '.kibana-threat-reports' as const;

/** Investigation conversation id namespace: the id is `uuidv5(${HUNT_INVESTIGATION_ID_NAMESPACE}${spaceId}|${reportId})`. */
export const HUNT_INVESTIGATION_ID_NAMESPACE = 'hunt:report:' as const;

/**
 * Investigation conversation id namespace for a Detection Watch review's subject (a coverage
 * gap, a tuned rule): the id is
 * `uuidv5(${WORKER_INVESTIGATION_ID_PREFIX}${spaceId}|${workerId}|${subjectId})`.
 */
export const WORKER_INVESTIGATION_ID_PREFIX = 'worker:subject:' as const;

/**
 * Global-catalog space sentinel on `.kibana-threat-reports`. Reads filter to
 * `{terms: { space_id: [currentSpaceId, HUNT_GLOBAL_SPACE_ID] }}`; feedback
 * writes are always space-scoped to the caller's concrete space, never this sentinel.
 */
export const HUNT_GLOBAL_SPACE_ID = '*' as const;

/** Read API for the curated Hunt Library catalog: list, and detail at `/{id}`. */
export const HUNT_LIBRARY_URL = `${HUNT_BASE}/library` as const;

/** Operator remediation: re-queue the cleanup of a Hunt session whose handoff did not complete. */
export const HUNT_HANDOFF_CLEANUP_RETRY_URL = `${HUNT_BASE}/handoff_cleanup/retry` as const;
