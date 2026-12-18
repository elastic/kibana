/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { SPACES_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { esTestConfig } from '@kbn/test-es-server';

import {
  getWorkloadBindingId,
  registerWorkloadBindingSavedObjectType,
  SERVICE_ACCOUNT_WORKLOAD_BINDING_TYPE,
} from '../service_accounts/bindings/binding_saved_object';
import { WorkloadBindingStore } from '../service_accounts/bindings/workload_binding_store';

describe('workload binding sweep', () => {
  const { hostname } = esTestConfig.getUrlParts();
  if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '::1') {
    throw new Error('The workload binding sweep test requires a local Elasticsearch endpoint.');
  }
  const { startES } = createTestServers({
    adjustTimeout: jest.setTimeout,
    settings: { es: { esArgs: ['search.allow_expensive_queries=false'] } },
  });
  let esServer: TestElasticsearchUtils;
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let store: WorkloadBindingStore;

  beforeAll(async () => {
    esServer = await startES();
    root = createRootWithCorePlugins({
      elasticsearch: { hosts: [new URL(esServer.hosts[0]).origin] },
    });
    await root.preboot();
    const setup = await root.setup();
    if (!setup.savedObjects.getTypeRegistry().getType(SERVICE_ACCOUNT_WORKLOAD_BINDING_TYPE)) {
      registerWorkloadBindingSavedObjectType(
        setup.savedObjects,
        encryptedSavedObjectsMock.createSetup()
      );
    }
    const start = await root.start();
    const client = start.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [SERVICE_ACCOUNT_WORKLOAD_BINDING_TYPE],
      excludedExtensions: [SPACES_EXTENSION_ID],
    });
    const encryptedClient = encryptedSavedObjectsMock.createClient();
    // The mock returns the stored binding as it is, without decrypting it.
    encryptedClient.getDecryptedAsInternalUser.mockImplementation((type, id, options) =>
      client.get(type, id, options)
    );
    store = new WorkloadBindingStore({
      client,
      encryptedClient,
      isEncryptionError: () => false,
      logger: loggingSystemMock.createLogger(),
      workloadTypes: { getWorkloadTypeName: () => undefined },
    });
  });

  afterAll(async () => {
    try {
      await root?.shutdown();
    } finally {
      await esServer?.stop();
    }
  });

  it('resumes across spaces after the last hit of the previous page is deleted', async () => {
    const rows = Array.from({ length: 4 }, (_, index) => ({
      pluginId: 'test',
      workloadType: 'job',
      workloadId: `job-${index}`,
      spaceId: index % 2 === 0 ? 'default' : 'other',
      serviceAccountId: 'account',
      boundBy: { type: 'user' as const, username: 'alice' },
      boundAt: '2026-01-01T00:00:00.000Z',
      canary: 'test',
    }));
    for (const row of rows) {
      expect(await store.bulkSet([row])).toEqual([expect.objectContaining({ ok: true })]);
    }
    const expected = rows.map(getWorkloadBindingId).sort();
    const query = { cutoff: '2026-01-02T00:00:00.000Z', size: 2 };
    const first = await store.findPageForSweep(query);
    expect(first.map(({ binding }) => getWorkloadBindingId(binding))).toEqual(expected.slice(0, 2));
    expect(first.map(({ sortKey }) => sortKey)).toEqual(expected.slice(0, 2));
    expect(await store.bulkDelete([first[1].binding])).toEqual([{ ok: true, value: true }]);
    const second = await store.findPageForSweep({ ...query, afterKey: first[1].sortKey });
    expect(second.map(({ binding }) => getWorkloadBindingId(binding))).toEqual(expected.slice(2));
    expect(second.map(({ sortKey }) => sortKey)).toEqual(expected.slice(2));
    expect(await store.findPageForSweep({ ...query, afterKey: second[1].sortKey })).toEqual([]);
  });

  it('deletes a binding only at the version that passed verification', async () => {
    const row = {
      pluginId: 'test',
      workloadType: 'job',
      workloadId: 'rewritten',
      spaceId: 'default',
      serviceAccountId: 'account',
      boundBy: { type: 'user' as const, username: 'alice' },
      boundAt: '2026-01-01T00:00:00.000Z',
      canary: 'test',
    };
    const getVerifiedVersion = async (): Promise<string> => {
      const verification = await store.verifyUnchanged(row, row, 'reaper');
      if (typeof verification === 'string') {
        throw new Error(`The binding did not verify: ${verification}`);
      }
      return verification.version;
    };

    expect(await store.bulkSet([row])).toEqual([expect.objectContaining({ ok: true })]);
    const staleVersion = await getVerifiedVersion();
    expect(await store.bulkSet([row])).toEqual([expect.objectContaining({ ok: true })]);
    const currentVersion = await getVerifiedVersion();
    expect(currentVersion).not.toEqual(staleVersion);

    const conflict = await store.delete(row, staleVersion).then(
      () => new Error('The delete at the stale version resolved.'),
      (error: Error) => error
    );
    expect(SavedObjectsErrorHelpers.isConflictError(conflict)).toBe(true);
    expect(await getVerifiedVersion()).toEqual(currentVersion);

    expect(await store.delete(row, currentVersion)).toBe(true);
    expect(await store.verifyUnchanged(row, row, 'reaper')).toBe('absent');
  });
});
