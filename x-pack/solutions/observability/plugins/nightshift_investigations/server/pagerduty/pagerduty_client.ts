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

/** Who is on call where, without the person: the policy and schedule the shift belongs to. */
export interface PagerDutyOnCall {
  policyId: string;
  policyName: string;
  policyUrl?: string;
  level?: number;
  scheduleName?: string;
  scheduleUrl?: string;
}

export interface PagerDutyClient {
  /** Reads a list endpoint to its end (or `limit` rows): `/services` under `services`. */
  list: (
    path: '/services' | '/teams' | '/escalation_policies',
    query?: Record<string, string | number>,
    options?: { limit?: number }
  ) => Promise<PagerDutyResource[]>;
  /** Who is on call now, by escalation policy and schedule (at most `limit` shifts). */
  onCalls: (options?: { limit?: number }) => Promise<PagerDutyOnCall[]>;
}

const asString = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const asWebUrl = (value: unknown) => {
  const text = asString(value);
  return text?.startsWith('https://') ? text : undefined;
};

export const createPagerDutyClient = ({
  execute,
}: {
  execute: ExecutePagerDutyRequest;
}): PagerDutyClient => {
  /** Reads the pages of a list endpoint, offset by offset, until it ends or `limit` rows. */
  const paged = async (
    path: string,
    key: string,
    query: Record<string, string | number>,
    limit: number
  ): Promise<unknown[]> => {
    const rows: unknown[] = [];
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
      const page = Array.isArray(body[key]) ? (body[key] as unknown[]) : [];
      rows.push(...page);
      if (body.more !== true || page.length === 0) {
        break;
      }
      offset += page.length;
    }
    return rows.slice(0, limit === Infinity ? undefined : limit);
  };

  return {
    list: async (path, query = {}, { limit = Infinity } = {}) =>
      (await paged(path, path.slice(1), query, limit)).filter(
        (row): row is PagerDutyResource =>
          typeof row === 'object' &&
          row !== null &&
          typeof (row as PagerDutyResource).id === 'string' &&
          typeof (row as PagerDutyResource).name === 'string'
      ),
    onCalls: async ({ limit = 500 } = {}) => {
      const rows = await paged('/oncalls', 'oncalls', {}, limit);
      return rows.flatMap((row): PagerDutyOnCall[] => {
        const entry = asRecord(row);
        const policy = asRecord(entry?.escalation_policy);
        const schedule = asRecord(entry?.schedule);
        const policyId = asString(policy?.id);
        const policyName = asString(policy?.summary) ?? asString(policy?.name);
        if (!policyId || !policyName) {
          return [];
        }
        return [
          {
            policyId,
            policyName,
            ...(asWebUrl(policy?.html_url) ? { policyUrl: asWebUrl(policy?.html_url) } : {}),
            ...(typeof entry?.escalation_level === 'number'
              ? { level: entry.escalation_level }
              : {}),
            ...(asString(schedule?.summary) ? { scheduleName: asString(schedule?.summary) } : {}),
            ...(asWebUrl(schedule?.html_url) ? { scheduleUrl: asWebUrl(schedule?.html_url) } : {}),
          },
        ];
      });
    },
  };
};
