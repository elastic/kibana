/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { EntityMetadataEventPayload } from '../../../../server/telemetry/events';
import {
  ENTITY_STORE_ROUTES,
  INTERNAL_HEADERS,
  PUBLIC_HEADERS,
} from '../../../scout/common/fixtures/constants';
import type { ApiClientFixture } from '../../../scout/common/fixtures/helpers';
import {
  optInToTelemetry,
  runStatusReportTaskSoon,
  waitForEntityMetadataEvent,
  waitForStatusReportTaskToSettle,
} from '../fixtures/telemetry';

// The suite owns this space, so its exact counts do not depend on what the default space holds
// and its teardown removes nothing it did not create.
const SPACE_ID = 'entity-store-telemetry';
const inSpace = (route: string) => `s/${SPACE_ID}/${route}`;

const TARGET_ID_PREFIX = 'host:links-target-';
const targetIds = (count: number) =>
  Array.from({ length: count }, (_, i) => `${TARGET_ID_PREFIX}${i}`);

const DAY_MS = 24 * 60 * 60_000;

// Hosts hold lists of 2, 4 and 60 `communicates_with` ids, and one of them also owns one entity.
// The 60 is above the 50 ids that log extraction keeps, which a list written through the API may exceed.
// Two hosts were first seen within the last week, one before it, one has a first seen date in the
// future and one has none.
const HOSTS: Array<{
  name: string;
  relationships: Record<string, number>;
  firstSeenDaysAgo?: number;
}> = [
  { name: 'links-a', relationships: { communicates_with: 2, owns: 1 }, firstSeenDaysAgo: 0 },
  { name: 'links-b', relationships: { communicates_with: 4 }, firstSeenDaysAgo: 3 },
  { name: 'links-c', relationships: { communicates_with: 60 }, firstSeenDaysAgo: 30 },
  { name: 'links-future', relationships: {}, firstSeenDaysAgo: -1 },
  { name: 'links-none', relationships: {} },
];
const GENERIC = { id: 'links-generic', relationships: { communicates_with: 7 } };

const toRelationships = (counts: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(counts).map(([type, count]) => [type, { ids: targetIds(count) }])
  );

// The create API leaves out the engine type that log extraction sets and the report counts by.
const toEntity = (
  id: string,
  type: string,
  counts: Record<string, number>,
  firstSeenDaysAgo?: number
) => ({
  id,
  EngineMetadata: { Type: type },
  relationships: toRelationships(counts),
  ...(firstSeenDaysAgo === undefined
    ? {}
    : {
        lifecycle: { first_seen: new Date(Date.now() - firstSeenDaysAgo * DAY_MS).toISOString() },
      }),
});

const relationshipOf = (event: EntityMetadataEventPayload, relationshipType: string) =>
  event.enrichment.relationships.find(({ type }) => type === relationshipType);

// The server loads a test plugin to read telemetry, which only a locally started server can do.
apiTest.describe(
  'Entity Store entity metadata telemetry',
  { tag: ['@local-stateful-classic'] },
  () => {
    let headers: Record<string, string>;
    let internalHeaders: Record<string, string>;
    let fromTimestamp: string;

    const reportedFor = (apiClient: ApiClientFixture, entityType: string) =>
      waitForEntityMetadataEvent(apiClient, internalHeaders, {
        namespace: SPACE_ID,
        entityType,
        fromTimestamp,
      });

    const uninstallFromSpace = (apiClient: ApiClientFixture) =>
      apiClient.post(inSpace(ENTITY_STORE_ROUTES.public.UNINSTALL), {
        headers,
        responseType: 'json',
        body: {},
      });

    apiTest.beforeAll(async ({ samlAuth, apiClient, apiServices, kbnClient }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      headers = { ...cookieHeader, ...PUBLIC_HEADERS };
      internalHeaders = { ...cookieHeader, ...INTERNAL_HEADERS };

      // A run that did not reach its teardown leaves the space and its store behind.
      await uninstallFromSpace(apiClient);
      await apiServices.spaces.delete(SPACE_ID);
      await apiServices.spaces.create({ id: SPACE_ID, name: 'Entity Store telemetry' });
      await optInToTelemetry(kbnClient);

      const installed = await apiClient.post(inSpace(ENTITY_STORE_ROUTES.public.INSTALL), {
        headers,
        responseType: 'json',
        body: {},
      });
      expect(installed).toHaveStatusCode(201);
      // Installing schedules a first run over the empty store. Let it finish before adding entities.
      await waitForStatusReportTaskToSettle(kbnClient, SPACE_ID);

      for (const { name } of HOSTS) {
        const created = await apiClient.post(
          inSpace(ENTITY_STORE_ROUTES.public.CRUD_CREATE('host')),
          { headers, responseType: 'json', body: { host: { name } } }
        );
        expect(created).toHaveStatusCode(200);
      }
      const createdGeneric = await apiClient.post(
        inSpace(ENTITY_STORE_ROUTES.public.CRUD_CREATE('generic')),
        { headers, responseType: 'json', body: { entity: { id: GENERIC.id } } }
      );
      expect(createdGeneric).toHaveStatusCode(200);

      const updated = await apiClient.put(
        `${inSpace(ENTITY_STORE_ROUTES.public.CRUD_BULK_UPDATE)}?force=true`,
        {
          headers,
          responseType: 'json',
          body: {
            entities: [
              ...HOSTS.map(({ name, relationships, firstSeenDaysAgo }) => ({
                type: 'host',
                doc: {
                  entity: toEntity(`host:${name}`, 'host', relationships, firstSeenDaysAgo),
                  host: { name },
                },
              })),
              {
                type: 'generic',
                doc: { entity: toEntity(GENERIC.id, 'generic', GENERIC.relationships) },
              },
            ],
          },
        }
      );
      expect(updated).toHaveStatusCode(200);
      expect(updated.body.errors).toStrictEqual([]);

      fromTimestamp = new Date().toISOString();
      await runStatusReportTaskSoon(kbnClient, SPACE_ID);
    });

    // Telemetry consent is left as it is: the server is configured opted in.
    apiTest.afterAll(async ({ apiClient, apiServices }) => {
      const uninstalled = await uninstallFromSpace(apiClient);
      await apiServices.spaces.delete(SPACE_ID);
      expect(uninstalled).toHaveStatusCode(200);
    });

    apiTest(
      'reports how many relationship ids the entities of a type hold',
      async ({ apiClient }) => {
        const event = await reportedFor(apiClient, 'host');

        expect(event.totalEntities).toBe(HOSTS.length);
        expect(
          event.collection.find(({ part }) => part === 'relationshipListLengths')?.outcome
        ).toBe('complete');

        // The upper percentiles are approximate, so only their bounds are checked.
        expect(relationshipOf(event, 'communicates_with')).toStrictEqual({
          type: 'communicates_with',
          entities: 3,
          links: {
            total: 66,
            p50: 4,
            p95: expect.toBeGreaterThan(4),
            p99: expect.toBeGreaterThan(4),
            max: 60,
          },
        });
        expect(relationshipOf(event, 'communicates_with')?.links?.p99).toBeLessThanOrEqual(60);

        expect(relationshipOf(event, 'owns')).toStrictEqual({
          type: 'owns',
          entities: 1,
          links: { total: 1, p50: 1, p95: 1, p99: 1, max: 1 },
        });
      }
    );

    apiTest('reports zeros for a relationship type that no entity holds', async ({ apiClient }) => {
      const event = await reportedFor(apiClient, 'host');

      expect(relationshipOf(event, 'supervises')).toStrictEqual({
        type: 'supervises',
        entities: 0,
        links: { total: 0, p50: 0, p95: 0, p99: 0, max: 0 },
      });
    });

    apiTest('counts a list only for the entity type that holds it', async ({ apiClient }) => {
      const event = await reportedFor(apiClient, 'generic');

      expect(relationshipOf(event, 'communicates_with')).toStrictEqual({
        type: 'communicates_with',
        entities: 1,
        links: { total: 7, p50: 7, p95: 7, p99: 7, max: 7 },
      });
    });

    apiTest(
      'reports how many entities were first seen in the last 7 days',
      async ({ apiClient }) => {
        const event = await reportedFor(apiClient, 'host');

        expect(event.activity.firstSeenLast7d).toBe(2);
      }
    );

    apiTest('sends counts only, with no entity id', async ({ apiClient }) => {
      const event = await reportedFor(apiClient, 'host');

      const serialized = JSON.stringify(event);
      expect(serialized).not.toContain(TARGET_ID_PREFIX);
      for (const { name } of HOSTS) {
        expect(serialized).not.toContain(name);
      }
    });
  }
);
