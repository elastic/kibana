/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { StorageIndexAdapter } from '@kbn/storage-adapter';
import type { EsTestCluster } from '@kbn/test';
import { createEsClientForTesting, createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import { omit } from 'lodash';
import { AiIndexService } from '../service';
import { aiIndicesIndexName, storageSettings, type StoredAiIndexDocument } from '../storage';

describe('the AI index storage after budgets were added', () => {
  jest.setTimeout(180_000);

  let esServer: EsTestCluster;
  let esClient: ReturnType<typeof createEsClientForTesting>;
  let service: AiIndexService;

  const dreaming = {
    enabled: true,
    schedule: { interval: '12h' },
    facts: [{ type: 'preference' }],
    maintenance: { enabled: true, schedule: { interval: '3h' }, sweep_size: 77, neighbors: 3 },
  };

  const legacyDocument: StoredAiIndexDocument = {
    id: 'legacy',
    space: 'default',
    description: 'Written before budgets existed',
    managed: false,
    date_created: '2026-11-01T00:00:00.000Z',
    date_modified: '2026-11-01T00:00:00.000Z',
    dest: { type: 'index', value: 'ai-index-idx-legacy' },
    automations: [],
    sources: [],
    traces: [],
    dreaming,
  };

  beforeAll(async () => {
    esServer = createTestEsCluster({
      log: new ToolingLog({ writeTo: process.stdout, level: 'error' }),
    });
    await esServer.start();
    esClient = createEsClientForTesting({
      esUrl: esServer.getHostUrls()[0],
      headers: { 'x-elastic-product-origin': 'kibana' },
    });
    const logger = loggingSystemMock.createLogger();
    await esClient.indices.create({ index: legacyDocument.dest.value });

    const legacyAdapter = new StorageIndexAdapter<typeof storageSettings, StoredAiIndexDocument>(
      esClient,
      logger,
      {
        ...storageSettings,
        schema: { properties: omit(storageSettings.schema.properties, 'budget') },
      } as unknown as typeof storageSettings
    );
    await legacyAdapter.getClient().index({ document: legacyDocument, refresh: 'wait_for' });

    service = new AiIndexService({ esClient, logger });
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  const mappedProperties = async () => {
    const mappings = await esClient.indices.getMapping({ index: aiIndicesIndexName });
    return Object.values(mappings)[0].mappings.properties ?? {};
  };

  it('has no budget mapping before the storage adapter upgrades it', async () => {
    expect(await mappedProperties()).not.toHaveProperty('budget');
  });

  it('reads an entry written without a budget, which has none', async () => {
    const aiIndex = await service.get('legacy', 'default');

    expect(aiIndex.budget).toBeUndefined();
    expect(aiIndex.dreaming).toEqual(dreaming);
  });

  it('saves the same config without a budget as it is, so the entry stays custom', async () => {
    const resolved = await service.setDreaming('legacy', 'default', dreaming);

    expect(resolved).toEqual({ dreaming, budget: 'custom' });
    expect(await mappedProperties()).toHaveProperty('budget');

    const aiIndex = await service.get('legacy', 'default');
    expect(aiIndex.budget).toBe('custom');
    expect(aiIndex.dreaming).toEqual(dreaming);
    expect(aiIndex.description).toBe(legacyDocument.description);
  });

  it('stores a tier, and keeps it through a replacement of the AI index', async () => {
    await service.setDreaming('legacy', 'default', dreaming, 'heavy');
    await service.put('legacy', 'default', {
      description: 'Replaced',
      dest: legacyDocument.dest,
      automations: [],
      sources: [],
      traces: [],
    });

    const aiIndex = await service.get('legacy', 'default');
    expect(aiIndex.budget).toBe('heavy');
    expect(aiIndex.dreaming?.schedule).toEqual({ interval: '6h' });
    expect(aiIndex.dreaming?.maintenance).toEqual(
      expect.objectContaining({ sweep_size: 500, neighbors: 10 })
    );
  });
});
