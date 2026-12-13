/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';

const EBT_HELPERS_PATH = 'internal/analytics_ftr_helpers';

// Shorter than Scout's 60s test timeout, so a missing event fails with what was asked for.
const EVENT_TIMEOUT_MS = 30_000;
// How long one request waits for the event, kept short so it stays under any HTTP client timeout.
const EVENT_REQUEST_WAIT_MS = 5_000;

export interface ReportedEventQuery {
  eventType: string;
  /** Only events reported after this time. */
  fromTimestamp: string;
  /** Property values the event must have, keyed by property name. */
  properties?: Record<string, string | number | boolean>;
}

const toQuery = (
  { eventType, fromTimestamp, properties = {} }: ReportedEventQuery,
  waitMs: number
) =>
  new URLSearchParams({
    takeNumberOfEvents: '1',
    eventTypes: JSON.stringify([eventType]),
    withTimeoutMs: String(waitMs),
    fromTimestamp,
    filters: JSON.stringify(
      Object.fromEntries(
        Object.entries(properties).map(([name, value]) => [`properties.${name}`, { eq: value }])
      )
    ),
  });

const readEvent = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  query: ReportedEventQuery,
  waitMs: number
): Promise<Record<string, unknown> | undefined> => {
  const response = await apiClient.get(`${EBT_HELPERS_PATH}/events?${toQuery(query, waitMs)}`, {
    headers,
    responseType: 'json',
  });
  if (response.statusCode !== 200) {
    throw new Error(
      `Reading telemetry events failed with ${response.statusCode}: ${JSON.stringify(
        response.body
      )}`
    );
  }
  const [event]: Array<{ properties: Record<string, unknown> }> = response.body;
  return event?.properties;
};

/** Opts the server in to EBT: an event reported while opted out never reaches the test shipper. */
export const optInToTelemetry = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>
): Promise<void> => {
  const response = await apiClient.post(`${EBT_HELPERS_PATH}/opt_in?consent=true`, {
    headers,
    responseType: 'json',
  });
  if (response.statusCode !== 200) {
    throw new Error(`Opting in to telemetry failed with ${response.statusCode}`);
  }
};

/** Returns the properties of the first event the Kibana server reported that matches the query. */
export const waitForReportedEvent = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  query: ReportedEventQuery
): Promise<Record<string, unknown>> => {
  const deadline = Date.now() + EVENT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const properties = await readEvent(apiClient, headers, query, EVENT_REQUEST_WAIT_MS);
    if (properties) {
      return properties;
    }
  }
  throw new Error(
    `No '${query.eventType}' event with ${JSON.stringify(
      query.properties ?? {}
    )} within ${EVENT_TIMEOUT_MS}ms`
  );
};

/** Waits `waitMs` for a matching event and returns it, or `undefined` when none was reported. */
export const reportedEventWithin = (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  query: ReportedEventQuery,
  waitMs: number
): Promise<Record<string, unknown> | undefined> => readEvent(apiClient, headers, query, waitMs);
