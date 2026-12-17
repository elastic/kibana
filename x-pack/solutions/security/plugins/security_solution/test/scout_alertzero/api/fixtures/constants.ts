/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { INTERNAL_API_HEADERS, type KibanaRole } from '@kbn/scout-security';
import {
  buildWorkerUrl,
  CANDIDATES_URL,
  FIND_OR_CREATE_INVESTIGATION_URL,
  HUNT_COORDINATOR_URL,
  HUNT_INDEX_SCOPE_URL,
  HUNT_WORKER_INDEX_COVERAGE_URL,
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
  WRITE_HUNT_EVIDENCE_URL,
} from '@kbn/alertzero-common';

/**
 * Threat intel, Hunt, and Worker routes are all `access: 'internal'` at version 1, so
 * every request needs the internal-origin header plus `elastic-api-version: 1`.
 * `kbn-xsrf` is additionally required for the mutating routes.
 */
export const TI_HEADERS = {
  ...INTERNAL_API_HEADERS,
  'kbn-xsrf': 'some-xsrf-token',
  'Content-Type': 'application/json;charset=UTF-8',
};

/** Hunt for_threat and hunt_behavior live beside the other hunt URLs; not yet in the common package. */
export const HUNT_FOR_THREAT_URL = '/internal/alertzero/hunt/hunt_for_threat' as const;
export const HUNT_BEHAVIOR_URL = '/internal/alertzero/hunt/hunt_behavior' as const;

export const HUNT_WORKER_URL = buildWorkerUrl(
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID
);

/** The hunt internal routes read with GET. */
export const HUNT_GET_ROUTES = [HUNT_INDEX_SCOPE_URL, HUNT_WORKER_INDEX_COVERAGE_URL] as const;

/** The eight hunt internal routes covered by the authz table. */
export const HUNT_READ_ROUTES = [
  HUNT_INDEX_SCOPE_URL,
  HUNT_WORKER_INDEX_COVERAGE_URL,
  CANDIDATES_URL,
  HUNT_FOR_THREAT_URL,
] as const;

export const HUNT_WRITE_ROUTES = [
  HUNT_COORDINATOR_URL,
  HUNT_BEHAVIOR_URL,
  FIND_OR_CREATE_INVESTIGATION_URL,
  WRITE_HUNT_EVIDENCE_URL,
] as const;

export const HUNT_ALL_ROUTES = [...HUNT_READ_ROUTES, ...HUNT_WRITE_ROUTES] as const;

/**
 * AlertZero read-only: Security read plus AlertZero read, no cluster privileges.
 * Sees supply status (including `inUseElsewhere`) but cannot Restore or PATCH Workers.
 */
export const ALERTZERO_READ_ONLY_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [],
  },
  kibana: [
    {
      base: [],
      feature: { siem: ['read'], alertzero: ['read'] },
      spaces: ['*'],
    },
  ],
};

/**
 * Security read only, no AlertZero feature: holds the base `securitySolution` API
 * privilege via `siem: ['read']` but not `RULES_API_ALL`, the boundary
 * `THREAT_INTEL_WRITE_AUTHZ` documents, so a read-only Security user cannot mutate
 * the source catalog and gets 403 on every hunt route.
 *
 * The threat intel routes read and write their hidden indices as the internal
 * user, so this role needs no Elasticsearch index privileges of its own.
 */
export const SECURITY_READ_ONLY_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [],
  },
  kibana: [
    {
      base: [],
      feature: { siem: ['read'] },
      spaces: ['*'],
    },
  ],
};

/**
 * AlertZero read plus index read, but no cluster privileges: it can resolve the hunt
 * patterns itself yet cannot read a role (`read_security`), so the worker coverage route
 * cannot compare against the built-in role.
 */
export const ALERTZERO_READ_NO_SECURITY_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['logs-*', 'custom-edr-*'], privileges: ['read', 'view_index_metadata'] }],
  },
  kibana: [
    {
      base: [],
      feature: { siem: ['read'], alertzero: ['read'] },
      spaces: ['*'],
    },
  ],
};

/**
 * AlertZero read plus Proposed Actions read, with read on the space's alerts index: the
 * least privilege that answers every trail route. The trail routes read alerts as the caller,
 * so without the index grant a missing index would be a 403 rather than a missing index.
 */
export const TRAILS_READER_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['.alerts-security.alerts-*'], privileges: ['read'] }],
  },
  kibana: [
    {
      base: [],
      feature: { alertzero: ['read'], proposals: ['read'] },
      spaces: ['*'],
    },
  ],
};

/**
 * What reading a resolved trail takes: the reader role plus the privileges of the other hops it
 * reads as the caller (the batch and review runs, and the Investigation). Without them a hop is
 * forbidden and the trail says so.
 */
export const TRAILS_FULL_READER_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['.alerts-security.alerts-*'], privileges: ['read'] }],
  },
  kibana: [
    {
      base: [],
      feature: {
        alertzero: ['read'],
        proposals: ['read'],
        agentBuilder: ['minimal_read'],
        workflowsManagement: ['read'],
      },
      spaces: ['*'],
    },
  ],
};

/**
 * AlertZero read without Proposed Actions: passes the list route, which never reads proposals,
 * and is refused by the summary, batch and alert routes.
 */
export const ALERTZERO_READ_NO_PROPOSALS_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['.alerts-security.alerts-*'], privileges: ['read'] }],
  },
  kibana: [
    {
      base: [],
      feature: { alertzero: ['read'] },
      spaces: ['*'],
    },
  ],
};
