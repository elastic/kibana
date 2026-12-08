/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A PagerDuty service or team as its REST API returns it (only what the import reads). */
export interface PagerDutyResource {
  id: string;
  name: string;
  description?: string | null;
  status?: string;
  /** PagerDuty's resource type, e.g. `service` or `escalation_policy`. */
  type?: string;
  /** The account's own web link to the resource, such as `https://acme.pagerduty.com/teams/P123`. */
  html_url?: string;
  last_incident_timestamp?: string | null;
  teams?: Array<{ id: string; summary?: string; html_url?: string }>;
}

/**
 * Runs one request through the PagerDuty HTTP connector. The connector adds the base URL and the
 * Authorization header; this code never sees the credentials.
 */
export type ExecutePagerDutyRequest = (params: {
  method: 'GET';
  path: string;
  query?: Record<string, string | number>;
  headers: Record<string, string>;
}) => Promise<{
  status: 'ok' | 'error';
  data?: unknown;
  message?: string;
  serviceMessage?: string;
}>;

const HEADERS = { Accept: 'application/vnd.pagerduty+json;version=2' };

/** Rows are large and the connector refuses responses over 1 MiB, so lists are read in small pages. */
export const PAGERDUTY_PAGE_SIZE = 25;

export class PagerDutyRequestError extends Error {}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export interface PagerDutyClient {
  /** Reads a list endpoint to its end (or `limit` rows): `/services` under `services`. */
  list: (
    path: '/services' | '/teams',
    query?: Record<string, string | number>,
    options?: { limit?: number }
  ) => Promise<PagerDutyResource[]>;
}

export const createPagerDutyClient = ({
  execute,
}: {
  execute: ExecutePagerDutyRequest;
}): PagerDutyClient => ({
  list: async (path, query = {}, { limit = Infinity } = {}) => {
    const key = path === '/services' ? 'services' : 'teams';
    const rows: PagerDutyResource[] = [];
    let offset = 0;
    while (rows.length < limit) {
      const response = await execute({
        method: 'GET',
        path,
        query: { ...query, limit: PAGERDUTY_PAGE_SIZE, offset },
        headers: HEADERS,
      });
      if (response.status !== 'ok') {
        throw new PagerDutyRequestError(
          `PagerDuty request failed: ${response.serviceMessage || response.message || 'unknown error'}`
        );
      }
      const wrapper = asRecord(response.data);
      const httpStatus = typeof wrapper?.status === 'number' ? wrapper.status : undefined;
      if (httpStatus !== undefined && httpStatus >= 400) {
        throw new PagerDutyRequestError(`PagerDuty answered with HTTP ${httpStatus}`);
      }
      const body = asRecord(wrapper?.data) ?? {};
      const page = (Array.isArray(body[key]) ? body[key] : []).filter(
        (row): row is PagerDutyResource =>
          typeof row === 'object' &&
          row !== null &&
          typeof (row as PagerDutyResource).id === 'string' &&
          typeof (row as PagerDutyResource).name === 'string'
      );
      rows.push(...page);
      if (body.more !== true || page.length === 0) {
        break;
      }
      offset += page.length;
    }
    return rows.slice(0, limit === Infinity ? undefined : limit);
  },
});
