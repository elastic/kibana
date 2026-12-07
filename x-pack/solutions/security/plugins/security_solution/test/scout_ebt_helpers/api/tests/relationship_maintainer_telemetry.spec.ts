/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { ENTITY_LATEST, getEntitiesAlias } from '@kbn/entity-store/common';
import {
  ENTITY_STORE_ROUTES,
  INTERNAL_HEADERS,
  PUBLIC_HEADERS,
} from '../../../scout/entity_analytics/api/fixtures/maintainers/constants';
import {
  seedLogDocument,
  waitForEntityStoreRunning,
} from '../../../scout/entity_analytics/api/fixtures/maintainers/helpers';
import {
  inSpace,
  optInToTelemetry,
  runMaintainerAndReadSummary,
  seedEntities,
  waitForFirstMaintainerRuns,
  type EntitySeed,
} from '../fixtures/maintainer_telemetry';

// The suite owns this space, so its exact counts do not depend on what the default space holds
// and its teardown removes nothing it did not create.
const SPACE_ID = 'relationship-telemetry';
const LATEST_ALIAS = getEntitiesAlias(ENTITY_LATEST, SPACE_ID);
const WORKDAY_INDEX = `logs-workday.user-${SPACE_ID}`;
const WORKDAY_MANAGER_EMAIL_FIELD = 'Manager_Email';
const MAINTAINER_IDS = ['administers', 'supervises'];
// Setup takes about 17s on a laptop. The budget is well above the two waits inside it (this one
// and the 30s for the maintainers' first runs), so a slow machine fails on the wait that names
// what is still missing and not on the hook timeout.
const SETUP_TIMEOUT_MS = 120_000;
const STORE_RUNNING_TIMEOUT_MS = 45_000;

// Every seeded name and id carries this domain, which is what the counts-only test looks for.
const DOMAIN = 'links.example.com';
const hostName = (label: string) => `${label}.${DOMAIN}`;
const hostId = (label: string) => `host:${hostName(label)}`;
const workdayEmail = (label: string) => `${label}@${DOMAIN}`;
const workdayUserId = (label: string) => `user:${workdayEmail(label)}@workday`;

const host = (label: string): EntitySeed => ({ id: hostId(label) });

// An Active Directory host naming the hosts it administers. `resolved` holds the ids an earlier
// run wrote for it.
const administrator = (
  label: string,
  { administers, resolved = [] }: { administers: string[]; resolved?: string[] }
): EntitySeed => ({
  id: hostId(label),
  source: 'entityanalytics_ad',
  relationships: {
    administers: {
      raw_identifiers: { host: { name: administers.map(hostName) } },
      ...(resolved.length > 0 ? { ids: resolved.map(hostId) } : {}),
    },
  },
});

const workdayUser = (label: string, supervises: string[] = []): EntitySeed => ({
  id: workdayUserId(label),
  source: 'workday',
  ...(supervises.length > 0
    ? { relationships: { supervises: { ids: supervises.map(workdayUserId) } } }
    : {}),
});

// The server loads a test plugin to read telemetry, which only a locally started server can do.
apiTest.describe(
  'Relationship maintainer run summary telemetry',
  { tag: ['@local-stateful-classic'] },
  () => {
    let headers: Record<string, string>;
    let internalHeaders: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth, apiClient, apiServices, kbnClient }) => {
      apiTest.setTimeout(SETUP_TIMEOUT_MS);
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      headers = { ...cookieHeader, ...PUBLIC_HEADERS };
      internalHeaders = { ...cookieHeader, ...INTERNAL_HEADERS };
      const spaceApiClient = inSpace(apiClient, SPACE_ID);

      // A run that did not reach its teardown leaves the space and its store behind.
      await spaceApiClient.post(ENTITY_STORE_ROUTES.public.UNINSTALL, {
        headers,
        responseType: 'json',
        body: {},
      });
      await apiServices.spaces.delete(SPACE_ID);
      await apiServices.spaces.create({ id: SPACE_ID, name: 'Relationship telemetry' });
      await optInToTelemetry(kbnClient);

      const installed = await spaceApiClient.post(ENTITY_STORE_ROUTES.public.INSTALL, {
        headers,
        responseType: 'json',
        body: {},
      });
      expect(installed).toHaveStatusCode(201);
      await waitForEntityStoreRunning(spaceApiClient, headers, STORE_RUNNING_TIMEOUT_MS);
      // Installing schedules a first run of every maintainer over the empty store. Letting those
      // finish keeps them from writing the lists the tests seed before the run under test does.
      await waitForFirstMaintainerRuns(spaceApiClient, internalHeaders, MAINTAINER_IDS);
    });

    apiTest.beforeEach(async ({ esClient }) => {
      await esClient.deleteByQuery({
        index: LATEST_ALIAS,
        refresh: true,
        query: { match_all: {} },
      });
    });

    // Telemetry consent is left as it is: the server is configured opted in.
    apiTest.afterAll(async ({ apiClient, apiServices, esClient }) => {
      await esClient.indices.deleteDataStream({ name: WORKDAY_INDEX }, { ignore: [404] });
      const uninstalled = await inSpace(apiClient, SPACE_ID).post(
        ENTITY_STORE_ROUTES.public.UNINSTALL,
        { headers, responseType: 'json', body: {} }
      );
      await apiServices.spaces.delete(SPACE_ID);
      expect(uninstalled).toHaveStatusCode(200);
    });

    apiTest('reports every id a first run writes as added', async ({ apiClient, esClient }) => {
      await seedEntities(esClient, SPACE_ID, [
        host('target-1'),
        host('target-2'),
        administrator('admin-a', { administers: ['target-1', 'target-2'] }),
        administrator('admin-b', { administers: ['target-1'] }),
      ]);

      const summary = await runMaintainerAndReadSummary(apiClient, internalHeaders, {
        spaceId: SPACE_ID,
        maintainerId: 'administers',
      });

      expect(summary.breakdown).toStrictEqual([
        { name: 'administers', count: 2, links: 3, linksAdded: 3, linksRemoved: 0 },
      ]);
    });

    apiTest(
      'reports the ids a run adds to and removes from the lists the store held',
      async ({ apiClient, esClient }) => {
        // `admin-a` swaps one host for another and `admin-b` keeps its list, so the three ids
        // written are a net change of none.
        await seedEntities(esClient, SPACE_ID, [
          host('target-1'),
          host('target-2'),
          host('target-3'),
          administrator('admin-a', {
            administers: ['target-2', 'target-3'],
            resolved: ['target-1', 'target-2'],
          }),
          administrator('admin-b', { administers: ['target-1'], resolved: ['target-1'] }),
        ]);

        const summary = await runMaintainerAndReadSummary(apiClient, internalHeaders, {
          spaceId: SPACE_ID,
          maintainerId: 'administers',
        });

        expect(summary.breakdown).toStrictEqual([
          { name: 'administers', count: 2, links: 3, linksAdded: 1, linksRemoved: 1 },
        ]);
      }
    );

    apiTest(
      'leaves out the ids added and removed when the run cleared the lists first',
      async ({ apiClient, esClient }) => {
        // Workday lists are cleared before they are rewritten, so the run cannot tell that the
        // manager kept one report and lost the other.
        await seedEntities(esClient, SPACE_ID, [
          workdayUser('manager', ['report', 'former-report']),
          workdayUser('report'),
          workdayUser('former-report'),
        ]);
        await seedLogDocument(esClient, {
          index: WORKDAY_INDEX,
          // Workday sets the timestamp from the hire date, and the maintainer reads recent ingests.
          timestamp: '2024-03-19T00:00:00.000Z',
          eventIngested: new Date(Date.now() - 5 * 60_000).toISOString(),
          event: { kind: 'asset', category: ['iam'], type: ['user'] },
          integrationFields: {
            user: { email: workdayEmail('report') },
            data_stream: { dataset: 'workday.user' },
            workday: { user: { [WORKDAY_MANAGER_EMAIL_FIELD]: workdayEmail('manager') } },
          },
        });

        const summary = await runMaintainerAndReadSummary(apiClient, internalHeaders, {
          spaceId: SPACE_ID,
          maintainerId: 'supervises',
        });

        expect(summary.breakdown).toStrictEqual([{ name: 'supervises', count: 1, links: 1 }]);
      }
    );

    apiTest('sends counts only, with no entity name or id', async ({ apiClient, esClient }) => {
      await seedEntities(esClient, SPACE_ID, [
        host('target-1'),
        administrator('admin-a', { administers: ['target-1'] }),
      ]);

      const summary = await runMaintainerAndReadSummary(apiClient, internalHeaders, {
        spaceId: SPACE_ID,
        maintainerId: 'administers',
      });

      expect(summary.funnel.applied).toBe(1);
      expect(JSON.stringify(summary)).not.toContain(DOMAIN);
    });
  }
);
