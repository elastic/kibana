/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import { PlainIndexDataClient } from './plain_index_data_client';

describe('PlainIndexDataClient', () => {
  const createDataAccess = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const logger = loggerMock.create();
    const dataAccess = new PlainIndexDataClient<{ id: string }>({
      esClient,
      indexName: '.workflows-executions',
      logger,
    });
    return { esClient, logger, dataAccess };
  };

  it('deleteByQuery targets the configured index', async () => {
    const { esClient, dataAccess } = createDataAccess();
    esClient.deleteByQuery.mockResolvedValue({ deleted: 2, total: 2 } as never);

    const query = { term: { workflowId: 'wf-1' } };
    await dataAccess.deleteByQuery({ query, refresh: true, conflicts: 'proceed' });

    expect(esClient.deleteByQuery).toHaveBeenCalledWith({
      index: '.workflows-executions',
      query,
      refresh: true,
      conflicts: 'proceed',
    });
  });

  it('refresh targets the configured index', async () => {
    const { esClient, dataAccess } = createDataAccess();

    await dataAccess.refresh();

    expect(esClient.indices.refresh).toHaveBeenCalledWith({ index: '.workflows-executions' });
  });

  it('bulk stamps the configured index on plain items', async () => {
    const { esClient, dataAccess } = createDataAccess();
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ create: { _id: 'a', _index: '.workflows-executions', result: 'created' } }],
    } as never);

    await dataAccess.bulk({
      items: [{ operation: 'create', document: { id: 'a' } }],
    });

    expect(esClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        operations: [{ create: { _id: 'a', _index: '.workflows-executions' } }, { id: 'a' }],
      })
    );
  });

  it('bulk updater mgets the configured index', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const dataAccess = new PlainIndexDataClient<{ id: string; status: string }>({
      esClient,
      indexName: '.workflows-executions',
      logger: loggerMock.create(),
    });
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'a',
          _index: '.workflows-executions',
          found: true,
          _source: { id: 'a', status: 'queued' },
          _seq_no: 0,
          _primary_term: 1,
        },
      ],
    } as never);
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        {
          update: {
            _id: 'a',
            _index: '.workflows-executions',
            result: 'updated',
            _seq_no: 1,
            _primary_term: 1,
          },
        },
      ],
    } as never);

    await dataAccess.bulk({
      items: [
        {
          operation: 'update',
          documentId: 'a',
          sourceFields: ['status'] as const,
          updater: (current) => (current.status === 'queued' ? { status: 'pending' } : 'noop'),
        },
      ],
    });

    expect(esClient.mget).toHaveBeenCalledWith({
      docs: [
        {
          _id: 'a',
          _index: '.workflows-executions',
          _source: { includes: ['status', 'deleted'] },
        },
      ],
    });
  });
});

describe('PlainIndexDataClient additional indexes', () => {
  const dataStream = '.workflows-executions-data-stream';
  const excludeDeleted = (query: Record<string, unknown>) => ({
    bool: {
      must: [query],
      must_not: [{ term: { deleted: true } }],
    },
  });

  const createDataAccess = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const dataAccess = new PlainIndexDataClient<{ id: string; status?: string; deleted?: boolean }>(
      {
        esClient,
        indexName: '.workflows-executions',
        additionalIndexesToQuery: [dataStream],
        logger: loggerMock.create(),
      }
    );
    return { esClient, dataAccess };
  };

  it('searches the plain index and the data stream, hiding soft-deleted docs', async () => {
    const { esClient, dataAccess } = createDataAccess();
    const query = { term: { workflowId: 'wf-1' } };

    await dataAccess.search({ query });

    expect(esClient.search).toHaveBeenCalledWith({
      index: ['.workflows-executions', dataStream],
      ignore_unavailable: true,
      allow_no_indices: true,
      query: excludeDeleted(query),
    });
  });

  it('counts the plain index and the data stream, hiding soft-deleted docs', async () => {
    const { esClient, dataAccess } = createDataAccess();
    const query = { term: { workflowId: 'wf-1' } };

    await dataAccess.count({ query });

    expect(esClient.count).toHaveBeenCalledWith({
      index: ['.workflows-executions', dataStream],
      ignore_unavailable: true,
      allow_no_indices: true,
      query: excludeDeleted(query),
    });
  });

  it('reads mget misses from the data stream and drops soft-deleted hits', async () => {
    const { esClient, dataAccess } = createDataAccess();
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'plain',
          _index: '.workflows-executions',
          found: true,
          _source: { id: 'plain', status: 'running' },
          _seq_no: 1,
          _primary_term: 1,
        },
        { _id: 'stream', _index: '.workflows-executions', found: false },
        { _id: 'tombstone', _index: '.workflows-executions', found: false },
        { _id: 'absent', _index: '.workflows-executions', found: false },
      ],
    } as never);
    esClient.search.mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'stream',
            _index: '.ds-workflows-executions-data-stream-000001',
            _seq_no: 4,
            _primary_term: 2,
            _source: { status: 'running' },
          },
          {
            _id: 'tombstone',
            _index: '.ds-workflows-executions-data-stream-000001',
            _source: { status: 'running', deleted: true },
          },
        ],
      },
    } as never);

    const result = await dataAccess.getByIds(['plain', 'stream', 'tombstone', 'absent'], {
      sourceIncludes: ['status'],
    });

    expect(esClient.search).toHaveBeenCalledWith({
      index: [dataStream],
      ignore_unavailable: true,
      allow_no_indices: true,
      query: excludeDeleted({ ids: { values: ['stream', 'tombstone', 'absent'] } }),
      size: 3,
      seq_no_primary_term: true,
      _source_includes: ['status'],
    });
    expect(result.items).toEqual([
      {
        document: { id: 'plain', status: 'running' },
        index: '.workflows-executions',
        seqNo: 1,
        primaryTerm: 1,
      },
      {
        document: { id: 'stream', status: 'running' },
        index: '.ds-workflows-executions-data-stream-000001',
        seqNo: 4,
        primaryTerm: 2,
      },
    ]);
    expect(result.missing).toEqual(['tombstone', 'absent']);
  });

  it('does not search the data stream when every id is on the plain index', async () => {
    const { esClient, dataAccess } = createDataAccess();
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'plain',
          _index: '.workflows-executions',
          found: true,
          _source: { id: 'plain' },
        },
      ],
    } as never);

    const result = await dataAccess.getByIds(['plain']);

    expect(esClient.search).not.toHaveBeenCalled();
    expect(result.missing).toEqual([]);
    expect(result.items.map(({ document }) => document.id)).toEqual(['plain']);
  });

  it('keeps writes on the plain index', async () => {
    const { esClient, dataAccess } = createDataAccess();
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ create: { _id: 'a', _index: '.workflows-executions', result: 'created' } }],
    } as never);
    esClient.deleteByQuery.mockResolvedValue({ deleted: 1, total: 1 } as never);

    await dataAccess.bulk({
      items: [{ operation: 'create', document: { id: 'a' } }],
    });
    await dataAccess.deleteByQuery({ query: { match_all: {} } });
    await dataAccess.refresh();

    expect(esClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        operations: [{ create: { _id: 'a', _index: '.workflows-executions' } }, { id: 'a' }],
      })
    );
    expect(esClient.deleteByQuery).toHaveBeenCalledWith({
      index: '.workflows-executions',
      query: { match_all: {} },
    });
    expect(esClient.indices.refresh).toHaveBeenCalledWith({ index: '.workflows-executions' });
  });

  it('normalizes legacy stringified errors in search results', async () => {
    const { esClient, dataAccess } = createDataAccess();
    const expectedError = { type: 'TaskRecoveryError', message: 'interrupted' };
    esClient.search.mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'exec-1',
            _index: '.workflows-executions',
            _source: { id: 'exec-1', status: 'failed', error: JSON.stringify(expectedError) },
          },
        ],
      },
    } as never);

    const result = await dataAccess.search({ query: { match_all: {} } });

    expect((result.hits.hits[0]._source as { error?: unknown })?.error).toEqual(expectedError);
  });
});
