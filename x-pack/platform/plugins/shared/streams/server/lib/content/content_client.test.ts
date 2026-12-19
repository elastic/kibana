/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IStorageClient } from '@kbn/storage-adapter';
import type { ContentStorageSettings, StoredContentPack } from './content_client';
import { ContentClient } from './content_client';

// Captured with object-hash 3.0.0. Stored content packs use this ID, so it must not change.
const EXISTING_ID = '1fb0f43b6c2f71ccbfcf6b18ad5a9527a98ee5e2';

const createClient = () => {
  const storedPack: StoredContentPack = {
    'stream.name': 'logs',
    'content.name': 'my-pack',
    dashboards: [],
  };
  const get = jest.fn().mockResolvedValue({ _source: storedPack });
  const index = jest.fn().mockResolvedValue({});
  const storageClient = { get, index } as unknown as IStorageClient<
    ContentStorageSettings,
    StoredContentPack
  >;
  return { client: new ContentClient({ storageClient }), get, index, storedPack };
};

describe('ContentClient', () => {
  it('reads a stored content pack by its existing ID', async () => {
    const { client, get, storedPack } = createClient();

    await expect(client.getStoredContentPack('logs', 'my-pack')).resolves.toBe(storedPack);
    expect(get).toHaveBeenCalledWith({ id: EXISTING_ID });
  });

  it('writes a content pack with its existing ID', async () => {
    const { client, index } = createClient();

    await client.upsertStoredContentPack('logs', { name: 'my-pack', dashboards: [] });

    expect(index).toHaveBeenCalledWith(expect.objectContaining({ id: EXISTING_ID }));
  });
});
