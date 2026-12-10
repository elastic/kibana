/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { errors } from '@elastic/elasticsearch';
import { StorageIndexAdapter } from '@kbn/storage-adapter';
import {
  createOwnershipEsStore,
  OWNERSHIP_INDEX_NAME,
  ownershipStorageSettings,
} from './ownership_es_store';

jest.mock('@kbn/storage-adapter', () => {
  const actual = jest.requireActual('@kbn/storage-adapter');
  return {
    ...actual,
    StorageIndexAdapter: jest.fn(),
  };
});

const notFound = () =>
  new errors.ResponseError({
    statusCode: 404,
    body: { error: { type: 'resource_not_found_exception' } },
    headers: {},
    meta: {} as never,
    warnings: [],
  });

describe('ownership ES store', () => {
  const logger = loggingSystemMock.createLogger();
  const get = jest.fn();
  const index = jest.fn().mockResolvedValue({});
  const del = jest.fn().mockResolvedValue({ acknowledged: true, result: 'deleted' });

  beforeEach(() => {
    get.mockReset();
    index.mockReset().mockResolvedValue({});
    del.mockReset().mockResolvedValue({ acknowledged: true, result: 'deleted' });
    jest.mocked(StorageIndexAdapter).mockImplementation(
      () =>
        ({
          getClient: () => ({ get, index, delete: del }),
        }) as never
    );
  });

  it('uses the Nightshift ownership index name', () => {
    expect(OWNERSHIP_INDEX_NAME).toBe('.kibana-nightshift-ownership');
    expect(ownershipStorageSettings.name).toBe(OWNERSHIP_INDEX_NAME);
  });

  it('reads attributes and OCC tokens, and treats 404 as empty', async () => {
    const store = createOwnershipEsStore({
      getEsClient: () => ({}) as never,
      logger,
    });
    get.mockResolvedValueOnce({
      _source: {
        spaceId: 'default',
        teams: [
          {
            slug: 'opex',
            name: 'Opex',
            status: 'accepted',
            aliases: [],
            history: [],
            services: [],
          },
        ],
        updatedAt: '2026-03-09T00:00:00.000Z',
      },
      _seq_no: 3,
      _primary_term: 1,
    });

    const doc = await store.read('default');
    expect(doc?.attributes.teams[0].slug).toBe('opex');
    expect(doc).toMatchObject({ seqNo: 3, primaryTerm: 1 });
    expect(get).toHaveBeenCalledWith({ id: 'default', seq_no_primary_term: true });

    get.mockRejectedValueOnce(notFound());
    expect(await store.read('empty')).toBeUndefined();
  });

  it('creates on first write and uses OCC on update', async () => {
    const store = createOwnershipEsStore({
      getEsClient: () => ({}) as never,
      logger,
    });
    const attributes = {
      teams: [
        {
          slug: 'opex',
          name: 'Opex',
          status: 'accepted' as const,
          aliases: [],
          history: [],
          services: [],
        },
      ],
    };

    await store.write('default', attributes);
    expect(index).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'default',
        op_type: 'create',
        refresh: 'wait_for',
        document: expect.objectContaining({ spaceId: 'default', teams: attributes.teams }),
      })
    );

    await store.write('default', attributes, { seqNo: 3, primaryTerm: 1 });
    expect(index).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'default',
        if_seq_no: 3,
        if_primary_term: 1,
        refresh: 'wait_for',
      })
    );
    expect(index.mock.calls.at(-1)[0].op_type).toBeUndefined();
  });

  it('deletes by space id', async () => {
    const store = createOwnershipEsStore({
      getEsClient: () => ({}) as never,
      logger,
    });
    await store.delete('default');
    expect(del).toHaveBeenCalledWith({ id: 'default', refresh: 'wait_for' });
  });
});
