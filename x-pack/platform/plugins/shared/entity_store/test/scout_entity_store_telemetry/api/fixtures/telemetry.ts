/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { apiTest } from '@kbn/scout';
import {
  ENTITY_STORE_ENTITY_METADATA_EVENT,
  type EntityMetadataEventPayload,
} from '../../../../server/telemetry/events';
import { INTERNAL_HEADERS } from '../../../scout/common/fixtures/constants';

type ApiWorkerFixtures = Parameters<Parameters<typeof apiTest>[2]>[0];
type KbnClientFixture = ApiWorkerFixtures['kbnClient'];
type ApiClientFixture = ApiWorkerFixtures['apiClient'];

const EBT_HELPERS_PATH = 'internal/analytics_ftr_helpers';
const STATUS_REPORT_TASK_PATH = `/internal/ftr/task_manager/${encodeURIComponent(
  'entity_store:v2:status_report_task:default'
)}`;
const { eventType: ENTITY_METADATA_EVENT_TYPE } = ENTITY_STORE_ENTITY_METADATA_EVENT;

const POLL_INTERVAL_MS = 1_000;
const TASK_TIMEOUT_MS = 120_000;
const EVENT_TIMEOUT_MS = 120_000;
// How long one request waits for the event, kept short so it stays under any HTTP client timeout.
const EVENT_REQUEST_WAIT_MS = 5_000;
// The task runs every 12 hours, so a next run this far away means the last one has finished.
const NEXT_RUN_IS_FAR_MS = 60 * 60_000;

interface TaskState {
  status: string;
  runAt: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opts the server in to or out of EBT; events reported while opted out never reach the test shipper. */
export const setTelemetryConsent = async (
  kbnClient: KbnClientFixture,
  consent: boolean
): Promise<void> => {
  await kbnClient.request({
    method: 'POST',
    path: `/${EBT_HELPERS_PATH}/opt_in`,
    headers: INTERNAL_HEADERS,
    query: { consent },
  });
};

/** Resolves once the status report task is idle with its next run hours away, so no run is pending or in progress. */
export const waitForStatusReportTaskToSettle = async (
  kbnClient: KbnClientFixture
): Promise<void> => {
  const deadline = Date.now() + TASK_TIMEOUT_MS;
  let last: TaskState | undefined;
  while (Date.now() < deadline) {
    const { data } = await kbnClient.request<TaskState>({
      method: 'GET',
      path: STATUS_REPORT_TASK_PATH,
      headers: INTERNAL_HEADERS,
    });
    last = data;
    if (data.status === 'idle' && Date.parse(data.runAt) - Date.now() > NEXT_RUN_IS_FAR_MS) {
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(
    `Status report task did not settle within ${TASK_TIMEOUT_MS}ms, last state: ${JSON.stringify(
      last
    )}`
  );
};

/** Asks Task Manager to run the status report task now. */
export const runStatusReportTaskSoon = async (kbnClient: KbnClientFixture): Promise<void> => {
  const { data } = await kbnClient.request<{ id: string; error?: string }>({
    method: 'POST',
    path: `${STATUS_REPORT_TASK_PATH}/run_soon`,
    headers: INTERNAL_HEADERS,
  });
  // The route answers 200 even when Task Manager refuses, and puts the reason in the body.
  if (data.error) {
    throw new Error(`Failed to run the status report task: ${data.error}`);
  }
};

/** Returns the entity metadata event reported for one entity type after the given time. */
export const waitForEntityMetadataEvent = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  { entityType, fromTimestamp }: { entityType: string; fromTimestamp: string }
): Promise<EntityMetadataEventPayload> => {
  const query = new URLSearchParams({
    takeNumberOfEvents: '1',
    eventTypes: JSON.stringify([ENTITY_METADATA_EVENT_TYPE]),
    withTimeoutMs: String(EVENT_REQUEST_WAIT_MS),
    fromTimestamp,
    filters: JSON.stringify({ 'properties.entityType': { eq: entityType } }),
  });
  const deadline = Date.now() + EVENT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await apiClient.get(`${EBT_HELPERS_PATH}/events?${query}`, {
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
    const [event]: Array<{ properties: EntityMetadataEventPayload }> = response.body;
    if (event) {
      return event.properties;
    }
  }
  throw new Error(
    `No '${ENTITY_METADATA_EVENT_TYPE}' event for entity type '${entityType}' within ${EVENT_TIMEOUT_MS}ms`
  );
};
