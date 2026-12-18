/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { EsClient } from '@kbn/scout';
import { FF_MIGRATE_LEGACY_SECURITY_ASSETS } from '../../../../../common';
import { getLegacySecurityLatestEntitiesIndexName } from '../../../../../common/domain/entity_index';
import { hashEuid } from '../../../../../common/domain/euid';
import { getLegacySecurityLatestIndexTemplateId } from '../../../../../server/domain/asset_manager/latest_index_template';
import {
  ENTITY_STORE_ROUTES,
  ENTITY_STORE_TAGS,
  INTERNAL_HEADERS,
  LATEST_INDEX,
} from '../../../common/fixtures/constants';
import { waitForFeatureFlag } from '../../../common/fixtures/helpers';

const LEGACY_LATEST_INDEX = getLegacySecurityLatestEntitiesIndexName('default');
const LEGACY_LATEST_TEMPLATE = getLegacySecurityLatestIndexTemplateId('default');

const SOURCE_DATA_STREAM = 'logs-legacy-latest-race-default';
const FROM_DATE = '2026-12-09T15:00:00Z';
const TO_DATE = '2026-12-09T15:10:00Z';
const HOST_IDS = ['race-host-1', 'race-host-2'];
const MIGRATED_HOST_ID = 'legacy-host-1';

const hostEntity = (id: string, timestamp: string) => ({
  '@timestamp': timestamp,
  entity: {
    id: `host:${id}`,
    name: `${id}-name`,
    type: 'Host',
    EngineMetadata: { Type: 'host', UntypedId: id },
  },
  host: { id, name: `${id}-name` },
});

const isConcreteIndex = async (esClient: EsClient, name: string): Promise<boolean> => {
  const indices = await esClient.indices.get({ index: name }, { ignore: [404] });
  return Object.hasOwn(indices ?? {}, name);
};

/** Waits for the migration task, which runs in the background once the flag turns on. */
const waitForLegacyLatestMigrated = async (
  esClient: EsClient,
  // Stays under Scout's 60s test timeout so this error surfaces instead of a bare timeout.
  { intervalMs = 1_000, timeoutMs = 40_000 } = {}
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isConcreteIndex(esClient, LEGACY_LATEST_INDEX))) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(
    `Timed out waiting for ${LEGACY_LATEST_INDEX} to be migrated after ${timeoutMs}ms`
  );
};

/** Pre-migration state: a lookup-mode legacy latest index holding one entity. */
const seedLegacyLatestIndex = async (esClient: EsClient) => {
  const mappings = await esClient.indices.getMapping({ index: LATEST_INDEX });
  await esClient.indices.create({
    index: LEGACY_LATEST_INDEX,
    settings: { 'index.mode': 'lookup' },
    mappings: mappings[LATEST_INDEX].mappings,
  });
  await esClient.index({
    index: LEGACY_LATEST_INDEX,
    id: hashEuid(`host:${MIGRATED_HOST_ID}`),
    document: hostEntity(MIGRATED_HOST_ID, '2026-12-09T14:00:00.000Z'),
    refresh: 'wait_for',
  });
};

const ingestHostLogs = async (esClient: EsClient) => {
  const response = await esClient.bulk({
    refresh: 'wait_for',
    operations: HOST_IDS.flatMap((id, i) => [
      { create: { _index: SOURCE_DATA_STREAM } },
      { '@timestamp': `2026-12-09T15:0${i + 1}:00Z`, host: { id, name: `${id}-name` } },
    ]),
  });
  expect(response.errors).toBe(false);
};

/**
 * Replays the write an extraction run issues when it resolved the legacy latest index before
 * the migration removed it: the same `update` + `doc_as_upsert` bulk shape as `ingestEntities`,
 * aimed at the legacy concrete name.
 */
const writeLikeStaleExtractionRun = async (esClient: EsClient) => {
  const response = await esClient.bulk({
    refresh: 'wait_for',
    operations: [
      { update: { _index: LEGACY_LATEST_INDEX, _id: hashEuid(`host:${HOST_IDS[0]}`) } },
      { doc: hostEntity(HOST_IDS[0], '2026-12-09T15:01:00.000Z'), doc_as_upsert: true },
    ],
  });
  expect(response.errors).toBe(false);
};

const cleanup = async (esClient: EsClient) => {
  await esClient.indices.deleteAlias(
    { index: LATEST_INDEX, name: LEGACY_LATEST_INDEX },
    { ignore: [404] }
  );
  await esClient.indices.delete({ index: LEGACY_LATEST_INDEX }, { ignore: [404] });
  await esClient.indices.deleteDataStream({ name: SOURCE_DATA_STREAM }, { ignore: [404] });
  await esClient.deleteByQuery(
    {
      index: LATEST_INDEX,
      query: {
        terms: { 'entity.id': [...HOST_IDS, MIGRATED_HOST_ID].map((id) => `host:${id}`) },
      },
      conflicts: 'proceed',
      refresh: true,
    },
    { ignore: [404] }
  );
};

apiTest.describe(
  'Entity Store logs extraction after the legacy latest index migration',
  { tag: ENTITY_STORE_TAGS },
  () => {
    let internalHeaders: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth, esClient, apiServices, apiClient }) => {
      const credentials = await samlAuth.asInteractiveUser('admin');
      internalHeaders = { ...credentials.cookieHeader, ...INTERNAL_HEADERS };
      // The migration is scheduled when the flag turns on, so it must start off on every
      // instance: one that never saw it off would not react to turning it on. An explicit
      // `false` is needed because the provider may enable the flag where no override is set.
      await apiServices.core.settings({
        'feature_flags.overrides': { [FF_MIGRATE_LEGACY_SECURITY_ASSETS]: false },
      });
      await waitForFeatureFlag(
        apiClient,
        internalHeaders,
        FF_MIGRATE_LEGACY_SECURITY_ASSETS,
        false
      );
      await cleanup(esClient);
    });

    apiTest.afterAll(async ({ esClient, apiServices }) => {
      await cleanup(esClient);
      await apiServices.core.settings({
        'feature_flags.overrides': { [FF_MIGRATE_LEGACY_SECURITY_ASSETS]: null },
      });
    });

    apiTest(
      'keeps extracting into the neutral latest index when a run still writes to the legacy name',
      async ({ apiClient, apiServices, esClient }) => {
        await seedLegacyLatestIndex(esClient);

        // Same path as an ECH upgrade: the flag turning on schedules the migration task.
        await apiServices.core.settings({
          'feature_flags.overrides': { [FF_MIGRATE_LEGACY_SECURITY_ASSETS]: true },
        });
        // Every instance must see the flag before the stale write
        await Promise.all([
          waitForLegacyLatestMigrated(esClient),
          waitForFeatureFlag(apiClient, internalHeaders, FF_MIGRATE_LEGACY_SECURITY_ASSETS, true),
        ]);

        // Migrated: legacy data moved to the neutral lookup index, and neither a legacy
        // concrete index nor a legacy template remains.
        expect(await esClient.indices.existsIndexTemplate({ name: LEGACY_LATEST_TEMPLATE })).toBe(
          false
        );
        const migrated = await esClient.search({
          index: LATEST_INDEX,
          query: { term: { 'entity.id': `host:${MIGRATED_HOST_ID}` } },
        });
        expect(migrated.hits.hits).toHaveLength(1);

        await ingestHostLogs(esClient);
        await writeLikeStaleExtractionRun(esClient);

        // The stale write must not have recreated the legacy name as a standard-mode index.
        expect(await isConcreteIndex(esClient, LEGACY_LATEST_INDEX)).toBe(false);

        const extraction = await apiClient.post(
          ENTITY_STORE_ROUTES.internal.FORCE_LOG_EXTRACTION('host'),
          {
            headers: internalHeaders,
            responseType: 'json',
            body: { fromDateISO: FROM_DATE, toDateISO: TO_DATE, process: 'single' },
          }
        );
        expect(extraction.statusCode).toBe(200);
        expect(extraction.body).toMatchObject({ success: true, count: HOST_IDS.length });

        await esClient.indices.refresh({ index: LATEST_INDEX });
        const latest = await esClient.search({
          index: LATEST_INDEX,
          size: 10,
          query: { terms: { 'entity.id': HOST_IDS.map((id) => `host:${id}`) } },
        });
        expect(latest.hits.hits).toHaveLength(HOST_IDS.length);
      }
    );
  }
);
