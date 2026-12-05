/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, KbnClient } from '@kbn/scout-security';
import {
  ENTITY_LATEST,
  getEntitiesAlias,
  type GetEntityMaintainersResponse,
} from '@kbn/entity-store/common';
import { hashEuid } from '@kbn/entity-store/common/domain/euid';
import type { RegisterEntityMaintainerConfig } from '@kbn/entity-store/server';
import {
  ENTITY_STORE_ROUTES,
  INTERNAL_HEADERS,
} from '../../../scout/entity_analytics/api/fixtures/maintainers/constants';
import {
  triggerMaintainerRun,
  type MaintainerApiClient,
} from '../../../scout/entity_analytics/api/fixtures/maintainers/helpers';

type MaintainerRunReport = Parameters<
  Parameters<NonNullable<RegisterEntityMaintainerConfig['run']>>[0]['telemetry']['report']
>[0];

/** The run summary a maintainer reports, with the identity the framework adds to it. */
export type MaintainerRunSummary = MaintainerRunReport & { id: string; namespace: string };

/** An entity document to put in the store, with the relationship fields a maintainer reads and writes. */
export interface EntitySeed {
  /** Entity id, with its type as the prefix: `host:<name>` or `user:<email>@<namespace>`. */
  id: string;
  /** Integration the entity came from, which maintainers select their actors by. */
  source?: string;
  relationships?: Record<
    string,
    {
      /** Ids as an earlier maintainer run would have resolved them. */
      ids?: string[];
      raw_identifiers?: Record<string, Record<string, string[]>>;
    }
  >;
}

const EBT_HELPERS_PATH = 'internal/analytics_ftr_helpers';
// The entity store does not export the event definition, so the name is repeated here.
const RUN_SUMMARY_EVENT_TYPE = 'entity_store_entity_maintainer_run_summary';

const POLL_INTERVAL_MS = 1_000;
// The first runs finish within a few seconds of the install that schedules them.
const FIRST_RUN_TIMEOUT_MS = 30_000;
// Shorter than Scout's 60s test timeout, so a run that reports nothing fails naming the event.
const EVENT_TIMEOUT_MS = 30_000;
// How long one request waits for the event, kept short so it stays under any HTTP client timeout.
const EVENT_REQUEST_WAIT_MS = 5_000;
// Later than the watermark any earlier run left, so incremental maintainers pick the entity up.
const SEEN_AHEAD_MS = 60 * 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends the requests of an API client to one Kibana space. */
export const inSpace = (apiClient: MaintainerApiClient, spaceId: string): MaintainerApiClient => ({
  get: (url, options) => apiClient.get(`s/${spaceId}/${url}`, options),
  post: (url, options) => apiClient.post(`s/${spaceId}/${url}`, options),
});

/**
 * Opts the server in to EBT; events reported while opted out never reach the test shipper. The
 * Scout server is configured opted in, so this only matters on a server that was opted out since.
 */
export const optInToTelemetry = async (kbnClient: KbnClient): Promise<void> => {
  await kbnClient.request({
    method: 'POST',
    path: `/${EBT_HELPERS_PATH}/opt_in`,
    headers: INTERNAL_HEADERS,
    query: { consent: true },
  });
};

/** Resolves once each maintainer has finished the run that installing the store schedules, so none is pending or in progress. */
export const waitForFirstMaintainerRuns = async (
  spaceApiClient: MaintainerApiClient,
  headers: Record<string, string>,
  maintainerIds: string[]
): Promise<void> => {
  const query = new URLSearchParams(maintainerIds.map((id) => ['ids', id]));
  const deadline = Date.now() + FIRST_RUN_TIMEOUT_MS;
  let pending = maintainerIds;
  while (Date.now() < deadline) {
    const { body } = await spaceApiClient.get(
      `${ENTITY_STORE_ROUTES.internal.ENTITY_MAINTAINERS_GET}?${query}`,
      { headers, responseType: 'json' }
    );
    const { maintainers = [] } = body as Partial<GetEntityMaintainersResponse>;
    pending = maintainerIds.filter(
      (maintainerId) => !maintainers.some(({ id, runs }) => id === maintainerId && runs > 0)
    );
    if (pending.length === 0) {
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(
    `Maintainers did not finish their first run within ${FIRST_RUN_TIMEOUT_MS}ms: ${pending.join(
      ', '
    )}`
  );
};

/** Indexes entity documents straight into the store of a space, as log extraction would have left them. */
export const seedEntities = async (
  esClient: EsClient,
  spaceId: string,
  entities: EntitySeed[]
): Promise<void> => {
  const seenAt = new Date(Date.now() + SEEN_AHEAD_MS).toISOString();
  const response = await esClient.bulk({
    index: getEntitiesAlias(ENTITY_LATEST, spaceId),
    refresh: 'wait_for',
    pipeline: '_none',
    operations: entities.flatMap(({ id, source, relationships }) => {
      const [type, ...nameParts] = id.split(':');
      const name = nameParts.join(':');
      return [
        { index: { _id: hashEuid(id) } },
        {
          '@timestamp': seenAt,
          entity: {
            id,
            name,
            EngineMetadata: { Type: type },
            lifecycle: { first_seen: seenAt, last_seen: seenAt },
            ...(source ? { source } : {}),
            ...(relationships ? { relationships } : {}),
          },
          [type]: { name },
        },
      ];
    }),
  });
  if (response.errors) {
    throw new Error(`Seeding entities failed: ${JSON.stringify(response.items)}`);
  }
};

const waitForRunSummary = async (
  apiClient: MaintainerApiClient,
  headers: Record<string, string>,
  {
    spaceId,
    maintainerId,
    fromTimestamp,
  }: { spaceId: string; maintainerId: string; fromTimestamp: string }
): Promise<MaintainerRunSummary> => {
  const query = new URLSearchParams({
    takeNumberOfEvents: '1',
    eventTypes: JSON.stringify([RUN_SUMMARY_EVENT_TYPE]),
    withTimeoutMs: String(EVENT_REQUEST_WAIT_MS),
    fromTimestamp,
    filters: JSON.stringify({
      'properties.namespace': { eq: spaceId },
      'properties.id': { eq: maintainerId },
    }),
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
    const [event] = response.body as Array<{ properties: MaintainerRunSummary }>;
    if (event) {
      return event.properties;
    }
  }
  throw new Error(
    `No '${RUN_SUMMARY_EVENT_TYPE}' event for maintainer '${maintainerId}' in space '${spaceId}' within ${EVENT_TIMEOUT_MS}ms`
  );
};

/** Runs a maintainer in a space to completion and returns the run summary it reported. */
export const runMaintainerAndReadSummary = async (
  apiClient: MaintainerApiClient,
  headers: Record<string, string>,
  { spaceId, maintainerId }: { spaceId: string; maintainerId: string }
): Promise<MaintainerRunSummary> => {
  const fromTimestamp = new Date().toISOString();
  await triggerMaintainerRun(inSpace(apiClient, spaceId), headers, maintainerId, { sync: true });
  return waitForRunSummary(apiClient, headers, { spaceId, maintainerId, fromTimestamp });
};
