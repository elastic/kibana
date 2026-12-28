/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import { DataStreamDataClient } from './data_stream_data_client';
import type { DataStreamMetadataManager } from './data_stream_metadata_manager';
import type { DocumentVersionManager } from './document_version_manager';

describe('DataStreamDataClient', () => {
  const DATA_STREAM = '.workflows-executions-ds';
  const BACKING_INDEX = '.ds-.workflows-executions-ds-000001';
  const LEGACY_INDEX = '.workflows-executions';
  const CREATED_AT = '2024-01-01T00:00:00.000Z';

  const createClient = (additionalIndexesToQuery: string[] = []) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const versionManager = {
      bulkGetVersions: jest.fn(async (ids: string[]) => ({
        versions: {},
        confirmedMissing: new Set(ids),
      })),
      bulkGetCachedVersions: jest.fn().mockReturnValue({}),
      setVersion: jest.fn(),
    };
    const meta = {
      retentionTime: '90d',
      backingIndexes: [BACKING_INDEX],
      writableIndex: BACKING_INDEX,
    };
    const metadataManager = {
      getMeta: () => meta,
      getMetaOrLoad: () => Promise.resolve(meta),
      reloadForMissedRead: jest.fn<Promise<string[]>, [readonly string[]]>(async () => []),
    };
    const dataAccess = new DataStreamDataClient<{
      id: string;
      createdAt: string;
      status?: string;
      deleted?: boolean;
    }>({
      esClient,
      dataStreamName: DATA_STREAM,
      versionManager: versionManager as unknown as DocumentVersionManager,
      metadataManager: metadataManager as unknown as DataStreamMetadataManager,
      additionalIndexesToQuery,
      dateField: 'createdAt',
      logger: loggerMock.create(),
    });
    return { esClient, versionManager, metadataManager, dataAccess };
  };

  const excludeDeletedQuery = (query: Record<string, unknown>) => ({
    bool: {
      must: [query],
      must_not: [{ term: { deleted: true } }],
    },
  });

  const updatedBulkItem = (id: string, seqNo: number) => ({
    update: {
      _id: id,
      _index: BACKING_INDEX,
      result: 'updated',
      _seq_no: seqNo,
      _primary_term: 1,
    },
  });

  it('retries a version-miss upsert create 409 as an update on the backing index', async () => {
    const { esClient, dataAccess } = createClient();

    esClient.bulk
      .mockResolvedValueOnce({
        errors: true,
        items: [
          {
            create: {
              _id: 'a',
              _index: BACKING_INDEX,
              error: {
                type: 'version_conflict_engine_exception',
                reason: 'document already exists (current version [1])',
              },
            },
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        errors: false,
        items: [
          {
            update: {
              _id: 'a',
              _index: BACKING_INDEX,
              result: 'updated',
              _seq_no: 1,
              _primary_term: 1,
            },
          },
        ],
      } as never);

    const result = await dataAccess.bulk({
      items: [
        {
          operation: 'upsert',
          document: { id: 'a', createdAt: CREATED_AT, status: 'running' },
        },
      ],
    });

    expect(result.errors).toBe(false);
    expect(result.items).toEqual([
      expect.objectContaining({ id: 'a', result: 'updated', error: undefined }),
    ]);
    expect(esClient.bulk).toHaveBeenCalledTimes(2);
    expect(esClient.bulk).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        operations: [
          { create: { _id: 'a', _index: DATA_STREAM } },
          { id: 'a', createdAt: CREATED_AT, status: 'running', '@timestamp': CREATED_AT },
        ],
      })
    );
    expect(esClient.bulk).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        operations: [
          { update: { _id: 'a', _index: BACKING_INDEX, retry_on_conflict: 3 } },
          { doc: { id: 'a', createdAt: CREATED_AT, status: 'running' } },
        ],
      })
    );
  });

  it('stamps the current time when an upsert creates a document with no date field', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-03-03T00:00:00.000Z'));
    try {
      const { esClient, dataAccess } = createClient();
      esClient.bulk.mockResolvedValue({
        errors: false,
        items: [
          {
            create: {
              _id: 'a',
              _index: BACKING_INDEX,
              result: 'created',
              _seq_no: 1,
              _primary_term: 1,
            },
          },
        ],
      } as never);

      const result = await dataAccess.bulk({
        items: [{ operation: 'upsert', document: { id: 'a', status: 'cancelled' } }],
      });

      expect(result.errors).toBe(false);
      expect(esClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          operations: [
            { create: { _id: 'a', _index: DATA_STREAM } },
            {
              id: 'a',
              status: 'cancelled',
              '@timestamp': '2026-03-03T00:00:00.000Z',
            },
          ],
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('fails an upsert locally when the version lookup did not confirm the document is absent', async () => {
    const { esClient, versionManager, dataAccess } = createClient();
    versionManager.bulkGetVersions.mockResolvedValue({
      versions: {},
      confirmedMissing: new Set(),
    });

    const result = await dataAccess.bulk({
      items: [{ operation: 'upsert', document: { id: 'a', status: 'cancelled' } }],
    });

    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(result.errors).toBe(true);
    expect(result.items[0].error).toEqual({
      type: 'illegal_state_exception',
      reason: '[_doc][a]: could not confirm the document is missing',
    });
  });

  it('does not rewrite a true create 409 into an update', async () => {
    const { esClient, dataAccess } = createClient();

    esClient.bulk.mockResolvedValue({
      errors: true,
      items: [
        {
          create: {
            _id: 'a',
            _index: BACKING_INDEX,
            error: {
              type: 'version_conflict_engine_exception',
              reason: 'document already exists',
            },
          },
        },
      ],
    } as never);

    const result = await dataAccess.bulk({
      items: [{ operation: 'create', document: { id: 'a', createdAt: CREATED_AT } }],
    });

    expect(result.errors).toBe(true);
    expect(result.items[0].error?.type).toBe('version_conflict_engine_exception');
    expect(esClient.bulk).toHaveBeenCalledTimes(1);
  });

  it('preserves request order when recovering one upsert among other items', async () => {
    const { esClient, dataAccess } = createClient();

    esClient.bulk
      .mockResolvedValueOnce({
        errors: true,
        items: [
          {
            create: {
              _id: 'a',
              _index: BACKING_INDEX,
              result: 'created',
              _seq_no: 0,
              _primary_term: 1,
            },
          },
          {
            create: {
              _id: 'b',
              _index: BACKING_INDEX,
              error: {
                type: 'version_conflict_engine_exception',
                reason: 'document already exists',
              },
            },
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        errors: false,
        items: [
          {
            update: {
              _id: 'b',
              _index: BACKING_INDEX,
              result: 'updated',
              _seq_no: 2,
              _primary_term: 1,
            },
          },
        ],
      } as never);

    const result = await dataAccess.bulk({
      items: [
        { operation: 'create', document: { id: 'a', createdAt: CREATED_AT } },
        {
          operation: 'upsert',
          document: { id: 'b', createdAt: CREATED_AT, status: 'running' },
        },
      ],
    });

    expect(result.errors).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(result.items[0].result).toBe('created');
    expect(result.items[1].result).toBe('updated');
  });

  it('keeps a response for every update of the same id', async () => {
    const { esClient, versionManager, dataAccess } = createClient();
    versionManager.bulkGetVersions.mockResolvedValue({
      versions: { a: { index: BACKING_INDEX, seqNo: 4, primaryTerm: 1 } },
      confirmedMissing: new Set(),
    });
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [updatedBulkItem('a', 5), updatedBulkItem('a', 6)],
    } as never);

    const result = await dataAccess.bulk({
      items: [
        { operation: 'update', document: { id: 'a', status: 'running' } },
        { operation: 'update', document: { id: 'a', status: 'completed' } },
      ],
    });

    expect(versionManager.bulkGetVersions).toHaveBeenCalledWith(['a']);
    expect(result.errors).toBe(false);
    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.result)).toEqual(['updated', 'updated']);
    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { update: { _id: 'a', _index: BACKING_INDEX, if_seq_no: 4, if_primary_term: 1 } },
      { doc: { id: 'a', status: 'running' } },
      { update: { _id: 'a', _index: BACKING_INDEX, if_seq_no: 4, if_primary_term: 1 } },
      { doc: { id: 'a', status: 'completed' } },
    ]);
  });

  it('fills every slot when repeated updates of the same id are missing', async () => {
    const { esClient, dataAccess } = createClient();
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        {
          create: {
            _id: 'b',
            _index: BACKING_INDEX,
            result: 'created',
            _seq_no: 0,
            _primary_term: 1,
          },
        },
      ],
    } as never);

    const result = await dataAccess.bulk({
      items: [
        { operation: 'update', document: { id: 'a', status: 'running' } },
        { operation: 'create', document: { id: 'b', createdAt: CREATED_AT } },
        { operation: 'update', document: { id: 'a', status: 'completed' } },
      ],
    });

    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(result.items).toHaveLength(3);
    expect(result.items[0].error?.type).toBe('document_missing_exception');
    expect(result.items[1].result).toBe('created');
    expect(result.items[2].error?.type).toBe('document_missing_exception');
    expect(result.items.map((item) => item.id)).toEqual(['a', 'b', 'a']);
  });

  it('creates every upsert of the same id when version lookup finds nothing', async () => {
    const { esClient, dataAccess } = createClient();
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        {
          create: {
            _id: 'a',
            _index: BACKING_INDEX,
            result: 'created',
            _seq_no: 0,
            _primary_term: 1,
          },
        },
        {
          create: {
            _id: 'a',
            _index: BACKING_INDEX,
            result: 'created',
            _seq_no: 1,
            _primary_term: 1,
          },
        },
      ],
    } as never);

    const result = await dataAccess.bulk({
      items: [
        { operation: 'upsert', document: { id: 'a', createdAt: CREATED_AT, status: 'running' } },
        { operation: 'upsert', document: { id: 'a', createdAt: CREATED_AT, status: 'completed' } },
      ],
    });

    expect(result.errors).toBe(false);
    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.result)).toEqual(['created', 'created']);
    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { create: { _id: 'a', _index: DATA_STREAM } },
      { id: 'a', createdAt: CREATED_AT, status: 'running', '@timestamp': CREATED_AT },
      { create: { _id: 'a', _index: DATA_STREAM } },
      { id: 'a', createdAt: CREATED_AT, status: 'completed', '@timestamp': CREATED_AT },
    ]);
  });

  it('treats a soft-deleted mget hit as missing, including a narrow projection', async () => {
    const { esClient, dataAccess } = createClient();
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'deleted-id',
          _index: BACKING_INDEX,
          found: true,
          _source: { status: 'running', deleted: true },
          _seq_no: 1,
          _primary_term: 1,
        },
      ],
    } as never);
    esClient.search.mockResolvedValue({ hits: { hits: [] } } as never);

    const result = await dataAccess.getByIds(['deleted-id'], { sourceIncludes: ['status'] });

    expect(result.items).toEqual([]);
    expect(result.missing).toEqual(['deleted-id']);
    expect(esClient.mget).toHaveBeenCalledWith({
      docs: [{ _index: BACKING_INDEX, _id: 'deleted-id' }],
      _source_includes: ['status', 'deleted'],
    });
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: excludeDeletedQuery({ ids: { values: ['deleted-id'] } }),
        _source_includes: ['status'],
      })
    );
  });

  it('throws when an id is unreadable in mget and absent from the search fallback', async () => {
    const { esClient, dataAccess } = createClient();
    esClient.mget.mockResolvedValue({
      docs: [{ _id: 'a', _index: BACKING_INDEX, error: { type: 'index_closed_exception' } }],
    } as never);
    // A closed index is skipped by ignore_unavailable, so the search looks complete.
    esClient.search.mockResolvedValue({
      _shards: { total: 0, successful: 0, failed: 0 },
      hits: { hits: [] },
    } as never);

    await expect(dataAccess.getByIds(['a'])).rejects.toThrow(
      'Incomplete Elasticsearch read for executions [a]'
    );
  });

  it('throws when the search fallback has failed shards', async () => {
    const { esClient, dataAccess } = createClient();
    esClient.mget.mockResolvedValue({
      docs: [{ _id: 'a', _index: BACKING_INDEX, found: false }],
    } as never);
    esClient.search.mockResolvedValue({
      _shards: { total: 2, successful: 1, failed: 1 },
      hits: { hits: [] },
    } as never);

    await expect(dataAccess.getByIds(['a'])).rejects.toThrow(
      'Incomplete Elasticsearch read for executions [a]'
    );
  });

  it('reads a write index added by a rollover before falling back to search', async () => {
    const ROLLED_OVER_INDEX = '.ds-.workflows-executions-ds-000002';
    const { esClient, metadataManager, dataAccess } = createClient();
    metadataManager.reloadForMissedRead.mockResolvedValue([ROLLED_OVER_INDEX]);
    esClient.mget
      .mockResolvedValueOnce({
        docs: [{ _id: 'a', _index: BACKING_INDEX, found: false }],
      } as never)
      .mockResolvedValueOnce({
        docs: [
          {
            _id: 'a',
            _index: ROLLED_OVER_INDEX,
            found: true,
            _source: { id: 'a', createdAt: CREATED_AT, status: 'pending' },
            _seq_no: 0,
            _primary_term: 1,
          },
        ],
      } as never);

    const result = await dataAccess.getByIds(['a']);

    expect(metadataManager.reloadForMissedRead).toHaveBeenCalledWith([BACKING_INDEX]);
    expect(esClient.mget).toHaveBeenNthCalledWith(2, {
      docs: [{ _index: ROLLED_OVER_INDEX, _id: 'a' }],
    });
    expect(esClient.search).not.toHaveBeenCalled();
    expect(result.missing).toEqual([]);
    expect(result.items).toEqual([
      expect.objectContaining({ index: ROLLED_OVER_INDEX, seqNo: 0, primaryTerm: 1 }),
    ]);
  });

  it('searches without a second mget when the reload finds no new backing index', async () => {
    const { esClient, metadataManager, dataAccess } = createClient();
    esClient.mget.mockResolvedValue({
      docs: [{ _id: 'a', _index: BACKING_INDEX, found: false }],
    } as never);
    esClient.search.mockResolvedValue({ hits: { hits: [] } } as never);

    const result = await dataAccess.getByIds(['a']);

    expect(metadataManager.reloadForMissedRead).toHaveBeenCalledTimes(1);
    expect(esClient.mget).toHaveBeenCalledTimes(1);
    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(result.missing).toEqual(['a']);
  });

  it('treats a missing legacy index as absence', async () => {
    const { esClient, dataAccess } = createClient([LEGACY_INDEX]);
    esClient.mget.mockResolvedValue({
      docs: [
        { _id: 'a', _index: BACKING_INDEX, found: false },
        { _id: 'a', _index: LEGACY_INDEX, error: { type: 'index_not_found_exception' } },
      ],
    } as never);
    esClient.search.mockResolvedValue({ hits: { hits: [] } } as never);

    expect((await dataAccess.getByIds(['a'])).missing).toEqual(['a']);
  });

  it('drops a soft-deleted search fallback hit from getByIds', async () => {
    const { esClient, dataAccess } = createClient();
    esClient.mget.mockResolvedValue({
      docs: [
        { _id: 'live-id', _index: BACKING_INDEX, found: false },
        { _id: 'deleted-id', _index: BACKING_INDEX, found: false },
      ],
    } as never);
    esClient.search.mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'live-id',
            _index: BACKING_INDEX,
            _source: { id: 'live-id', status: 'running' },
            _seq_no: 2,
            _primary_term: 1,
          },
          {
            _id: 'deleted-id',
            _index: BACKING_INDEX,
            _source: { id: 'deleted-id', status: 'running', deleted: true },
            _seq_no: 3,
            _primary_term: 1,
          },
        ],
      },
    } as never);

    const result = await dataAccess.getByIds(['live-id', 'deleted-id'], {
      sourceIncludes: ['status'],
    });

    expect(result.items.map((item) => item.document.id)).toEqual(['live-id']);
    expect(result.missing).toEqual(['deleted-id']);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: excludeDeletedQuery({ ids: { values: ['live-id', 'deleted-id'] } }),
      })
    );
  });

  it('does not run an updater when mget returns a soft-deleted document', async () => {
    const { esClient, dataAccess } = createClient();
    const updater = jest.fn(() => ({ status: 'pending' }));
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'a',
          _index: BACKING_INDEX,
          found: true,
          _source: { status: 'queued', deleted: true },
          _seq_no: 1,
          _primary_term: 1,
        },
      ],
    } as never);
    esClient.search.mockResolvedValue({ hits: { hits: [] } } as never);

    const result = await dataAccess.bulk({
      items: [
        {
          operation: 'update',
          documentId: 'a',
          sourceFields: ['status'],
          updater,
        },
      ],
    });

    expect(updater).not.toHaveBeenCalled();
    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(result.items[0].error?.type).toBe('document_missing_exception');
    expect(esClient.mget).toHaveBeenCalledWith({
      docs: [
        {
          _id: 'a',
          _index: BACKING_INDEX,
          _source: { includes: ['status', 'deleted'] },
        },
      ],
    });
  });

  it('does not run an updater when only the search fallback finds a soft-deleted document', async () => {
    const { esClient, dataAccess } = createClient();
    const updater = jest.fn(() => ({ status: 'pending' }));
    esClient.mget.mockResolvedValue({
      docs: [{ _id: 'a', _index: BACKING_INDEX, found: false }],
    } as never);
    esClient.search.mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'a',
            _index: BACKING_INDEX,
            _source: { status: 'queued', deleted: true },
            _seq_no: 1,
            _primary_term: 1,
          },
        ],
      },
    } as never);

    const result = await dataAccess.bulk({
      items: [
        {
          operation: 'update',
          documentId: 'a',
          sourceFields: ['status'],
          updater,
        },
      ],
    });

    expect(updater).not.toHaveBeenCalled();
    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(result.items[0].error?.type).toBe('document_missing_exception');
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: [DATA_STREAM],
        _source: { includes: ['status', 'deleted'] },
      })
    );
    expect(esClient.mget).toHaveBeenCalledTimes(1);
  });

  describe('refresh', () => {
    it('refreshes the data stream and ignores a missing legacy index', async () => {
      const { esClient, dataAccess } = createClient([LEGACY_INDEX]);

      await dataAccess.refresh();

      expect(esClient.indices.refresh).toHaveBeenNthCalledWith(1, { index: DATA_STREAM });
      expect(esClient.indices.refresh).toHaveBeenNthCalledWith(2, {
        index: [LEGACY_INDEX],
        ignore_unavailable: true,
      });
    });

    it('refreshes only the data stream when no legacy index is configured', async () => {
      const { esClient, dataAccess } = createClient();

      await dataAccess.refresh();

      expect(esClient.indices.refresh).toHaveBeenCalledTimes(1);
      expect(esClient.indices.refresh).toHaveBeenCalledWith({ index: DATA_STREAM });
    });
  });

  describe('deleteByQuery', () => {
    const query = { term: { workflowId: 'wf-1' } };

    it('issues one native delete_by_query across the stream and the legacy index', async () => {
      const { esClient, dataAccess } = createClient([LEGACY_INDEX]);
      const response = {
        deleted: 5,
        batches: 1,
        version_conflicts: 2,
        failures: [{ id: 'fail-1', index: LEGACY_INDEX, status: 409 }],
        timed_out: false,
      };
      esClient.deleteByQuery.mockResolvedValue(response as never);

      const result = await dataAccess.deleteByQuery({ query, refresh: true });

      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.deleteByQuery).toHaveBeenCalledWith({
        query,
        refresh: true,
        index: [DATA_STREAM, LEGACY_INDEX],
        ignore_unavailable: true,
      });
      // Tombstones from the former soft-delete purge must match too, so the
      // query is passed through without the excludeDeleted wrapper.
      expect(esClient.search).not.toHaveBeenCalled();
      expect(esClient.bulk).not.toHaveBeenCalled();
      expect(result).toBe(response);
    });

    it('targets only the data stream when no legacy index is configured', async () => {
      const { esClient, dataAccess } = createClient();
      esClient.deleteByQuery.mockResolvedValue({ deleted: 0, timed_out: false } as never);

      await dataAccess.deleteByQuery({ query });

      expect(esClient.deleteByQuery).toHaveBeenCalledWith({
        query,
        index: [DATA_STREAM],
        ignore_unavailable: true,
      });
    });

    it('passes conflicts through to the native call', async () => {
      const { esClient, dataAccess } = createClient([LEGACY_INDEX]);
      esClient.deleteByQuery.mockResolvedValue({ deleted: 0, timed_out: false } as never);

      await dataAccess.deleteByQuery({ query, conflicts: 'proceed' });

      expect(esClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ conflicts: 'proceed' })
      );
    });
  });
});
