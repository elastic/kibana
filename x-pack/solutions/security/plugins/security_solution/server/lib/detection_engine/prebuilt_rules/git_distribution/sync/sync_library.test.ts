/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { getPrebuiltRuleMock } from '../../model/rule_assets/prebuilt_rule_asset.mock';
import type { ContentChange, ContentSource } from '../content_source';
import type { LibraryDefinition } from '../library_definition';
import { syncLibrary } from './sync_library';
import type { LibrarySyncState, LibrarySyncStateStore } from './sync_state';

const definition: LibraryDefinition = {
  id: 'elastic',
  transport: { type: 'static', url: 'https://feed.test', channel: 'main' },
  trust: { type: 'sshsig', publicKeys: [] },
  write: 'none',
};

function rule(ruleId: string, version: number): ContentChange {
  return {
    type: 'upsert',
    ruleId,
    version,
    current: true,
    body: { ...getPrebuiltRuleMock({ rule_id: ruleId, version }) },
  };
}

function setup(state: LibrarySyncState | undefined, changes: ContentChange[]) {
  const savedObjectsClient = savedObjectsClientMock.create();
  const stateStore: LibrarySyncStateStore = {
    read: jest.fn().mockResolvedValue(state),
    write: jest.fn().mockResolvedValue(undefined),
  };
  const source: ContentSource = {
    head: jest.fn().mockResolvedValue({ id: 'new', seq: 2 }),
    diff: jest.fn().mockImplementation(async function* () {
      yield* changes;
    }),
    stats: jest
      .fn()
      .mockReturnValue({
        requests: 3,
        bytes: 2048,
        bySource: { bundles: { requests: 3, bytes: 2048 } },
      }),
  };
  const withLock = jest.fn(async (_id: string, callback: () => Promise<unknown>) => callback());

  savedObjectsClient.bulkCreate.mockImplementation(async (objects) => ({
    saved_objects: objects.map((object) => ({ ...object, references: [] })) as never,
  }));
  savedObjectsClient.bulkDelete.mockResolvedValue({ statuses: [] });

  return {
    savedObjectsClient,
    stateStore,
    source,
    withLock,
    run: () =>
      syncLibrary(definition, source, {
        savedObjectsClient,
        stateStore,
        withLock: withLock as never,
        logger: loggingSystemMock.createLogger(),
        now: () => new Date('2026-12-14T00:00:00Z'),
      }),
  };
}

describe('syncLibrary', () => {
  const state: LibrarySyncState = {
    libraryId: 'elastic',
    revisionId: 'old',
    seq: 1,
    syncedAt: '2026-12-01T00:00:00Z',
    status: 'synced',
  };

  it('writes changed assets under deterministic ids and records the new revision', async () => {
    const { run, savedObjectsClient, stateStore, source, withLock } = setup(state, [
      rule('a', 1),
      rule('a', 2),
      { type: 'revoke', ruleId: 'b', version: 3 },
    ]);

    await expect(run()).resolves.toMatchObject({
      status: 'synced',
      upserted: 2,
      deleted: 1,
      stats: {
        sourceRequests: 3,
        sourceBytes: 2048,
        writeRequests: 2,
        bySource: { bundles: { requests: 3, bytes: 2048 } },
      },
    });

    expect(withLock).toHaveBeenCalledWith('prebuilt-rules-sync:elastic', expect.any(Function));
    expect(source.diff).toHaveBeenCalledWith({ id: 'old', seq: 1 }, { id: 'new', seq: 2 });
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({ type: 'security-rule', id: 'a_1' }),
        expect.objectContaining({ type: 'security-rule', id: 'a_2' }),
      ],
      { overwrite: true }
    );
    expect(savedObjectsClient.bulkDelete).toHaveBeenCalledWith(
      [{ type: 'security-rule', id: 'b_3' }],
      { force: true }
    );
    expect(stateStore.write).toHaveBeenCalledWith({
      libraryId: 'elastic',
      revisionId: 'new',
      seq: 2,
      syncedAt: '2026-12-14T00:00:00.000Z',
      status: 'synced',
    });
  });

  it('does nothing when the stored revision is the head', async () => {
    const { run, savedObjectsClient, stateStore, source } = setup(
      { ...state, revisionId: 'new', seq: 2 },
      []
    );

    await expect(run()).resolves.toMatchObject({ status: 'up_to_date' });
    expect(source.diff).not.toHaveBeenCalled();
    expect(savedObjectsClient.bulkCreate).not.toHaveBeenCalled();
    expect(stateStore.write).not.toHaveBeenCalled();
  });

  it('starts from nothing on the first sync', async () => {
    const { run, source } = setup(undefined, [rule('a', 1)]);

    await run();

    expect(source.diff).toHaveBeenCalledWith(undefined, { id: 'new', seq: 2 });
  });

  it('keeps the stored revision when the diff fails halfway', async () => {
    const { run, stateStore, source } = setup(state, [rule('a', 1)]);

    (source.diff as jest.Mock).mockImplementation(async function* () {
      yield rule('a', 1);
      throw new Error('bundle corrupted');
    });

    await expect(run()).rejects.toThrow('bundle corrupted');
    expect(stateStore.write).toHaveBeenCalledTimes(1);
    expect(stateStore.write).toHaveBeenCalledWith({
      ...state,
      status: 'failed',
      error: 'bundle corrupted',
    });
  });

  it('fails the sync on an asset that does not validate', async () => {
    const { run, stateStore } = setup(state, [
      {
        type: 'upsert',
        ruleId: 'a',
        version: 1,
        current: true,
        body: { rule_id: 'a', version: 1 },
      },
    ]);

    await expect(run()).rejects.toThrow();
    expect(stateStore.write).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: 'synced' })
    );
  });
});
