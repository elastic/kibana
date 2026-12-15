/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { existsSync, readFileSync, statSync } from 'fs';

import { AUDIT_LOG_PATH } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const AUDIT_EVENT_TIMEOUT_MS = 20_000;

/** The fields of an ECS audit event that the authentication specs read. */
export interface AuditLogEvent {
  event: { action: string; outcome?: string };
  trace?: { id?: string };
  user?: { name?: string };
  kibana?: { authentication_provider?: string };
}

/** An audit event matches a query when its action and outcome are equal and, if given, so is the provider. */
export interface AuditEventQuery {
  action: string;
  outcome: string;
  provider?: string;
}

const matchesQuery = (auditEvent: AuditLogEvent, query: AuditEventQuery) =>
  auditEvent.event?.action === query.action &&
  auditEvent.event?.outcome === query.outcome &&
  (query.provider === undefined || auditEvent.kibana?.authentication_provider === query.provider);

/**
 * Reads the audit log file that the Kibana server of the config set writes to `AUDIT_LOG_PATH`.
 *
 * The file is shared and only ever grows, so a reader sees only the events that were written after it
 * was created. Create one at the start of a test instead of truncating the file, which would also drop
 * the events of any other test. The Kibana server must run on the machine that runs the specs.
 */
export function createAuditLogReader() {
  const startOffset = existsSync(AUDIT_LOG_PATH) ? statSync(AUDIT_LOG_PATH).size : 0;

  const readEvents = (): AuditLogEvent[] => {
    if (!existsSync(AUDIT_LOG_PATH)) {
      return [];
    }
    const written = readFileSync(AUDIT_LOG_PATH).subarray(startOffset).toString('utf8');
    // Skip a trailing line that the server is still writing.
    const completeLines = written.slice(0, written.lastIndexOf('\n') + 1);

    return completeLines
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as AuditLogEvent);
  };

  return {
    /**
     * Waits until every query has matched at least one event, then returns all the events that match any
     * query, in the order they were logged, so that a spec can also assert that an event was logged once.
     */
    async waitForEvents(queries: AuditEventQuery[]): Promise<AuditLogEvent[]> {
      let matchingEvents: AuditLogEvent[] = [];

      await expect
        .poll(
          () => {
            matchingEvents = readEvents().filter((auditEvent) =>
              queries.some((query) => matchesQuery(auditEvent, query))
            );
            return queries.every((query) =>
              matchingEvents.some((auditEvent) => matchesQuery(auditEvent, query))
            );
          },
          {
            message: `Expected audit events ${JSON.stringify(queries)} in ${AUDIT_LOG_PATH}`,
            timeout: AUDIT_EVENT_TIMEOUT_MS,
          }
        )
        .toBe(true);

      return matchingEvents;
    },
  };
}

/** The queries for the events that one login and one logout of `provider` produce. */
export const loginAndLogoutQueries = (provider: string): AuditEventQuery[] => [
  { action: 'user_login', outcome: 'success', provider },
  { action: 'user_logout', outcome: 'unknown', provider },
];

/**
 * Asserts that `events` is exactly one `user_login` and one `user_logout` of `username` through
 * `provider`, which is what a session that is used more than once must produce.
 */
export function assertSingleLoginAndLogout(
  events: AuditLogEvent[],
  { username, provider }: { username: string; provider: string }
) {
  expect(events).toHaveLength(2);

  const [login, logout] = events;
  expect(login.event.action).toBe('user_login');
  expect(login.event.outcome).toBe('success');
  expect(typeof login.trace?.id).toBe('string');
  expect(login.user?.name).toBe(username);
  expect(login.kibana?.authentication_provider).toBe(provider);

  expect(logout.event.action).toBe('user_logout');
  expect(logout.event.outcome).toBe('unknown');
  expect(typeof logout.trace?.id).toBe('string');
  expect(logout.user?.name).toBe(username);
  expect(logout.kibana?.authentication_provider).toBe(provider);
}

/** Asserts that `events` is exactly one failed `user_login` through `provider`. */
export function assertSingleFailedLogin(
  events: AuditLogEvent[],
  { provider }: { provider: string }
) {
  expect(events).toHaveLength(1);

  const [failure] = events;
  expect(failure.event.action).toBe('user_login');
  expect(failure.event.outcome).toBe('failure');
  expect(typeof failure.trace?.id).toBe('string');
  expect(failure.kibana?.authentication_provider).toBe(provider);
}
