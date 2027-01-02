/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * `get` and `delete` must address a document by `_id` without depending on a refresh.
 *
 * The index gets `refresh_interval: 30s`, so a search can't see a fresh write for up to 30s.
 * An explicit interval also turns off search-idle refresh-on-search, which would otherwise make
 * a search look realtime on a quiet test cluster. Every write below uses `refresh: false`, the
 * same state another caller sees while a concurrent `wait_for` write is still in flight.
 */

import { createTestServers, type TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import type { Logger } from '@kbn/core/server';
import type { Client } from '@elastic/elasticsearch';
import { isResponseError } from '@kbn/es-errors';
import type { SimpleIStorageClient } from '../../..';
import { StorageIndexAdapter, type StorageSettings } from '../../..';
import * as getSchemaVersionModule from '../../get_schema_version';

const TEST_INDEX_NAME = 'test_realtime_get_delete';

const createLoggerMock = (): jest.Mocked<Logger> => {
  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    get: jest.fn(),
  } as unknown as jest.Mocked<Logger>;
  logger.get.mockReturnValue(logger);
  return logger;
};

const storageSettings = {
  name: TEST_INDEX_NAME,
  schema: { properties: { foo: { type: 'keyword' } } },
} satisfies StorageSettings;

const statusOf = (error: unknown) => (isResponseError(error) ? error.statusCode : undefined);

describe('StorageIndexAdapter get and delete with a slow refresh', () => {
  let esServer: TestElasticsearchUtils;
  let esClient: Client;
  let client: SimpleIStorageClient<typeof storageSettings>;

  const isSearchable = async (id: string) => {
    const response = await esClient.search({
      index: TEST_INDEX_NAME,
      query: { ids: { values: [id] } },
    });
    return response.hits.hits.length > 0;
  };

  const existsRealtime = async (id: string) =>
    (await esClient.get({ index: TEST_INDEX_NAME, id }, { ignore: [404] })).found;

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: jest.setTimeout,
      settings: { kbn: { cliArgs: { oss: false } } },
    });
    esServer = await startES();
    jest.spyOn(getSchemaVersionModule, 'getSchemaVersion').mockReturnValue('current_version');
    esClient = esServer.es.getClient();
    client = new StorageIndexAdapter(esClient, createLoggerMock(), storageSettings).getClient();

    // Create the index through the adapter, then slow its refresh down.
    await client.index({ id: 'bootstrap', document: { foo: 'bootstrap' } });
    await esClient.indices.putSettings({
      index: TEST_INDEX_NAME,
      settings: { index: { refresh_interval: '30s' } },
    });
  });

  afterAll(async () => {
    await client?.clean();
    await esServer?.stop();
  });

  it('get finds an unrefreshed write and returns its version', async () => {
    const written = await client.index({ id: 'get1', document: { foo: 'bar' }, refresh: false });

    expect(await isSearchable('get1')).toBe(false);

    const response = await client.get({ id: 'get1' });
    expect(response).toMatchObject({
      _id: 'get1',
      found: true,
      _source: { foo: 'bar' },
      _seq_no: written._seq_no,
      _primary_term: written._primary_term,
    });
  });

  it('get still throws a 404 for a missing document', async () => {
    const error = await client.get({ id: 'missing' }).catch((e) => e);
    expect(statusOf(error)).toBe(404);
  });

  it('a versioned write based on get succeeds before the refresh', async () => {
    await client.index({ id: 'occ1', document: { foo: 'v1' }, refresh: false });

    const current = await client.get({ id: 'occ1' });
    await client.index({
      id: 'occ1',
      document: { foo: 'v2' },
      if_seq_no: current._seq_no,
      if_primary_term: current._primary_term,
      refresh: false,
    });

    expect((await client.get({ id: 'occ1' }))._source).toEqual({ foo: 'v2' });
  });

  it('delete removes an unrefreshed document', async () => {
    await client.index({ id: 'del1', document: { foo: 'bar' }, refresh: false });
    expect(await isSearchable('del1')).toBe(false);

    const response = await client.delete({ id: 'del1', refresh: false });

    expect(response).toEqual({ acknowledged: true, result: 'deleted' });
    expect(await existsRealtime('del1')).toBe(false);
  });

  it('delete returns not_found for a missing document', async () => {
    expect(await client.delete({ id: 'missing', refresh: false })).toEqual({
      acknowledged: true,
      result: 'not_found',
    });
  });

  it('a versioned delete fails with 409 on a stale version and succeeds on the current one', async () => {
    await client.index({ id: 'del2', document: { foo: 'v1' }, refresh: false });
    const stale = await client.get({ id: 'del2' });
    await client.index({ id: 'del2', document: { foo: 'v2' }, refresh: false });

    const error = await client
      .delete({
        id: 'del2',
        if_seq_no: stale._seq_no,
        if_primary_term: stale._primary_term,
        refresh: false,
      })
      .catch((e) => e);
    expect(statusOf(error)).toBe(409);
    expect(await existsRealtime('del2')).toBe(true);

    const current = await client.get({ id: 'del2' });
    expect(
      await client.delete({
        id: 'del2',
        if_seq_no: current._seq_no,
        if_primary_term: current._primary_term,
        refresh: false,
      })
    ).toEqual({ acknowledged: true, result: 'deleted' });
    expect(await existsRealtime('del2')).toBe(false);
  });

  it('a versioned bulk delete fails the item with 409 on a stale version', async () => {
    await client.index({ id: 'bulk1', document: { foo: 'v1' }, refresh: false });
    const stale = await client.get({ id: 'bulk1' });
    await client.index({ id: 'bulk1', document: { foo: 'v2' }, refresh: false });

    const staleResponse = await client.bulk({
      operations: [
        {
          delete: { _id: 'bulk1', if_seq_no: stale._seq_no, if_primary_term: stale._primary_term },
        },
      ],
      refresh: false,
    });
    expect(staleResponse.errors).toBe(true);
    expect(staleResponse.items[0].delete?.status).toBe(409);
    expect(await existsRealtime('bulk1')).toBe(true);

    const current = await client.get({ id: 'bulk1' });
    const currentResponse = await client.bulk({
      operations: [
        {
          delete: {
            _id: 'bulk1',
            if_seq_no: current._seq_no,
            if_primary_term: current._primary_term,
          },
        },
      ],
      refresh: false,
    });
    expect(currentResponse.errors).toBe(false);
    expect(await existsRealtime('bulk1')).toBe(false);
  });

  it('repeating a versioned delete that succeeded throws 409, not not_found', async () => {
    await client.index({ id: 'del3', document: { foo: 'v1' }, refresh: false });
    const current = await client.get({ id: 'del3' });
    const versionedDelete = () =>
      client.delete({
        id: 'del3',
        if_seq_no: current._seq_no,
        if_primary_term: current._primary_term,
        refresh: false,
      });

    expect(await versionedDelete()).toEqual({ acknowledged: true, result: 'deleted' });
    expect(statusOf(await versionedDelete().catch((e) => e))).toBe(409);
    expect(await existsRealtime('del3')).toBe(false);
  });

  it('repeating a versioned bulk delete that succeeded fails the item with 409', async () => {
    await client.index({ id: 'bulk2', document: { foo: 'v1' }, refresh: false });
    const current = await client.get({ id: 'bulk2' });
    const versionedBulkDelete = () =>
      client.bulk({
        operations: [
          {
            delete: {
              _id: 'bulk2',
              if_seq_no: current._seq_no,
              if_primary_term: current._primary_term,
            },
          },
        ],
        refresh: false,
      });

    const first = await versionedBulkDelete();
    expect(first.errors).toBe(false);
    expect(first.items[0].delete?.result).toBe('deleted');

    const second = await versionedBulkDelete();
    expect(second.errors).toBe(true);
    expect(second.items[0].delete?.status).toBe(409);
  });

  it('delete and get on a store that was never written create no index', async () => {
    const unused = new StorageIndexAdapter(esClient, createLoggerMock(), {
      name: 'test_never_written',
      schema: { properties: { foo: { type: 'keyword' } } },
    }).getClient();

    expect(await unused.delete({ id: 'x' })).toEqual({ acknowledged: true, result: 'not_found' });
    expect(statusOf(await unused.get({ id: 'x' }).catch((e) => e))).toBe(404);
    const resolved = await esClient.indices.resolveIndex({
      name: 'test_never_written*',
      expand_wildcards: 'all',
    });
    expect([...resolved.indices, ...resolved.aliases]).toEqual([]);
  });

  it('delete and bulk delete fail, and delete nothing, when the alias resolves to 2 indices', async () => {
    const logger = createLoggerMock();
    const multi = new StorageIndexAdapter(esClient, logger, {
      name: 'test_multi_index',
      schema: { properties: { foo: { type: 'keyword' } } },
    }).getClient();
    await multi.index({ id: 'kept', document: { foo: 'bar' } });
    // Something outside the adapter adds a 2nd index to the alias. Its name is outside the
    // template's pattern, so the template's write alias does not apply to it.
    await esClient.indices.create({ index: 'test_multi_index_extra' });
    await esClient.indices.updateAliases({
      actions: [
        {
          add: {
            index: 'test_multi_index_extra',
            alias: 'test_multi_index',
            is_write_index: false,
          },
        },
      ],
    });

    await expect(multi.delete({ id: 'kept' })).rejects.toThrow(
      'Delete refused: Storage alias [test_multi_index] resolves to 2 indices'
    );
    await expect(multi.bulk({ operations: [{ delete: { _id: 'kept' } }] })).rejects.toThrow(
      'Bulk delete refused'
    );
    const getError = await multi.get({ id: 'kept' }).catch((e) => e);
    expect(statusOf(getError)).toBeDefined();
    expect(statusOf(getError)).not.toBe(404);

    expect(
      (await esClient.get({ index: 'test_multi_index-000001', id: 'kept' }, { ignore: [404] }))
        .found
    ).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[test_multi_index-000001, test_multi_index_extra]')
    );

    await esClient.indices.delete({ index: 'test_multi_index_extra' });
    await multi.clean();
  });

  it('delete and bulk delete fail, and delete nothing, when the alias has no write index flag', async () => {
    const unflagged = new StorageIndexAdapter(esClient, createLoggerMock(), {
      name: 'test_unflagged_alias',
      schema: { properties: { foo: { type: 'keyword' } } },
    }).getClient();
    await unflagged.index({ id: 'kept', document: { foo: 'bar' } });
    // Something outside the adapter re-adds the alias without `is_write_index`. Elasticsearch
    // still writes through a single-index alias like this, but the adapter always sets the flag.
    await esClient.indices.updateAliases({
      actions: [
        { remove: { index: 'test_unflagged_alias-000001', alias: 'test_unflagged_alias' } },
        { add: { index: 'test_unflagged_alias-000001', alias: 'test_unflagged_alias' } },
      ],
    });
    const aliases = await esClient.indices.getAlias({ name: 'test_unflagged_alias' });
    expect(
      aliases['test_unflagged_alias-000001'].aliases.test_unflagged_alias.is_write_index
    ).toBeUndefined();

    await expect(unflagged.delete({ id: 'kept' })).rejects.toThrow(
      'Delete refused: Storage alias [test_unflagged_alias] resolves to [test_unflagged_alias-000001], but no index is marked as its write index (is_write_index: true). Nothing was deleted.'
    );
    await expect(unflagged.bulk({ operations: [{ delete: { _id: 'kept' } }] })).rejects.toThrow(
      'Bulk delete refused'
    );
    expect((await unflagged.get({ id: 'kept' }))._source).toEqual({ foo: 'bar' });
    expect(
      (await esClient.get({ index: 'test_unflagged_alias-000001', id: 'kept' }, { ignore: [404] }))
        .found
    ).toBe(true);

    await unflagged.clean();
  });
});
