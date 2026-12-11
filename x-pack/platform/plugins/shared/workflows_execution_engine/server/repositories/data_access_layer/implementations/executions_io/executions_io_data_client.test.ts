/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import { WORKFLOWS_EXECUTIONS_IO_DATA_STREAM } from './constants';
import {
  ExecutionsIoDataClient,
  setWriteIoToStream,
  type StepExecutionIoStore,
} from './executions_io_data_client';
import type { DataStreamMetadataManager } from '../data_stream/data_stream_metadata_manager';

const NEWER_INDEX = '.ds-workflows-executions-io-000002';
const OLDER_INDEX = '.ds-workflows-executions-io-000001';

describe('ExecutionsIoDataClient', () => {
  afterEach(() => {
    setWriteIoToStream(false);
  });
  const logger = loggerMock.create();
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let stepExecutionsDataClient: { bulk: jest.Mock; getByIds: jest.Mock };
  let client: ExecutionsIoDataClient;

  beforeEach(() => {
    logger.warn.mockClear();
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    stepExecutionsDataClient = {
      bulk: jest.fn().mockResolvedValue({ items: [], errors: false }),
      getByIds: jest.fn(async (ids: string[]) => ({ items: [], missing: ids })),
    };
    const metadataManager = {
      getMeta: () => ({
        retentionTime: undefined,
        backingIndexes: [OLDER_INDEX, NEWER_INDEX],
        writableIndex: NEWER_INDEX,
      }),
    } as unknown as DataStreamMetadataManager;
    client = new ExecutionsIoDataClient({
      esClient,
      metadataManager,
      logger,
      stepExecutionsDataClient: stepExecutionsDataClient as unknown as StepExecutionIoStore,
    });
    esClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
    esClient.mget.mockImplementation((params) =>
      Promise.resolve({
        docs: (params?.docs ?? []).map((doc) => ({
          _index: doc._index ?? '',
          _id: doc._id ?? '',
          found: false as const,
        })),
      })
    );
  });

  it('returns an empty result without reading Elasticsearch', async () => {
    await expect(client.getByIds([])).resolves.toEqual({ items: [], missing: [] });
    expect(esClient.mget).not.toHaveBeenCalled();
    expect(stepExecutionsDataClient.getByIds).not.toHaveBeenCalled();
  });

  it('reads the newer backing index first and defaults a missing size to 0', async () => {
    setWriteIoToStream(true);
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _index: NEWER_INDEX,
          _id: 'input:step-1',
          found: true,
          _source: {
            id: 'input:step-1',
            type: 'input',
            value: { a: 1 },
            '@timestamp': '2026-01-01T00:00:00.000Z',
          },
          _seq_no: 3,
          _primary_term: 1,
        },
        {
          _index: OLDER_INDEX,
          _id: 'input:step-1',
          found: true,
          _source: {
            id: 'input:step-1',
            type: 'input',
            value: { stale: true },
            size: 9,
            '@timestamp': '2025-01-01T00:00:00.000Z',
          },
        },
      ],
    } as never);

    const result = await client.getByIds(['input:step-1']);

    expect(esClient.mget).toHaveBeenCalledTimes(1);
    expect(esClient.search).not.toHaveBeenCalled();
    expect(stepExecutionsDataClient.getByIds).not.toHaveBeenCalled();
    expect(esClient.mget).toHaveBeenCalledWith({
      docs: [
        { _index: NEWER_INDEX, _id: 'input:step-1' },
        { _index: OLDER_INDEX, _id: 'input:step-1' },
      ],
    });
    expect(result.missing).toEqual([]);
    expect(result.items).toEqual([
      {
        document: {
          id: 'input:step-1',
          executionId: 'step-1',
          type: 'input',
          value: { a: 1 },
          size: 0,
          '@timestamp': '2026-01-01T00:00:00.000Z',
        },
        index: NEWER_INDEX,
        seqNo: 3,
        primaryTerm: 1,
      },
    ]);
  });

  it('searches the IO data stream when the recent backing indexes miss', async () => {
    setWriteIoToStream(true);
    esClient.mget.mockResolvedValue({
      docs: [
        { _index: NEWER_INDEX, _id: 'output:step-1', found: false },
        { _index: OLDER_INDEX, _id: 'output:step-1', found: false },
      ],
    } as never);
    esClient.search.mockResolvedValue({
      hits: {
        hits: [
          {
            _index: '.ds-workflows-executions-io-000000',
            _id: 'output:step-1',
            _seq_no: 8,
            _primary_term: 1,
            _source: {
              id: 'output:step-1',
              executionId: 'step-1',
              type: 'output',
              value: { result: 1 },
              '@timestamp': '2026-01-02T00:00:00.000Z',
            },
          },
        ],
      },
    } as never);

    const result = await client.getByIds(['output:step-1']);

    expect(esClient.search).toHaveBeenCalledWith({
      index: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
      ignore_unavailable: true,
      size: 1,
      seq_no_primary_term: true,
      query: { ids: { values: ['output:step-1'] } },
    });
    expect(esClient.mget).toHaveBeenCalledTimes(1);
    expect(stepExecutionsDataClient.getByIds).not.toHaveBeenCalled();
    expect(result.missing).toEqual([]);
    expect(result.items).toEqual([
      {
        document: {
          id: 'output:step-1',
          executionId: 'step-1',
          type: 'output',
          value: { result: 1 },
          size: 0,
          '@timestamp': '2026-01-02T00:00:00.000Z',
        },
        index: '.ds-workflows-executions-io-000000',
        seqNo: 8,
        primaryTerm: 1,
      },
    ]);
  });

  it('reads input and output from the step client without reading the IO stream', async () => {
    const stepDataStream = '.ds-.workflows-step-executions-data-stream-2026.12.07-000001';
    esClient.mget.mockResolvedValueOnce({
      docs: [
        { _index: NEWER_INDEX, _id: 'input:step-1', found: false },
        { _index: OLDER_INDEX, _id: 'input:step-1', found: false },
        { _index: NEWER_INDEX, _id: 'output:step-1', found: false },
        { _index: OLDER_INDEX, _id: 'output:step-1', found: false },
        { _index: NEWER_INDEX, _id: 'output:run-1', found: false },
        { _index: OLDER_INDEX, _id: 'output:run-1', found: false },
      ],
    } as never);
    stepExecutionsDataClient.getByIds.mockImplementation(async (ids: string[]) => ({
      items: ids.includes('step-1')
        ? [
            {
              document: { id: 'step-1', input: { a: 1 }, output: { b: 2 } },
              index: stepDataStream,
              seqNo: 7,
              primaryTerm: 1,
            },
          ]
        : [],
      missing: ids.filter((id) => id !== 'step-1'),
    }));

    const result = await client.getByIds(['input:step-1', 'output:step-1', 'output:run-1']);

    expect(stepExecutionsDataClient.getByIds).toHaveBeenNthCalledWith(1, ['step-1'], {
      sourceIncludes: ['input', 'output'],
    });
    expect(stepExecutionsDataClient.getByIds).toHaveBeenNthCalledWith(2, ['run-1'], {
      sourceIncludes: ['output'],
    });
    expect(esClient.mget).not.toHaveBeenCalled();
    expect(esClient.search).not.toHaveBeenCalled();
    expect(result.missing).toEqual(['output:run-1']);
    expect(result.items).toEqual([
      {
        document: {
          id: 'input:step-1',
          executionId: 'step-1',
          type: 'input',
          value: { a: 1 },
          '@timestamp': '',
        },
        index: stepDataStream,
        seqNo: 7,
        primaryTerm: 1,
      },
      {
        document: {
          id: 'output:step-1',
          executionId: 'step-1',
          type: 'output',
          value: { b: 2 },
          '@timestamp': '',
        },
        index: stepDataStream,
        seqNo: 7,
        primaryTerm: 1,
      },
    ]);
  });

  it('reads only value.reasoning from the data stream and the step output', async () => {
    setWriteIoToStream(true);
    esClient.mget.mockResolvedValue({
      docs: [
        { _index: NEWER_INDEX, _id: 'output:step-1', found: false },
        { _index: OLDER_INDEX, _id: 'output:step-1', found: false },
      ],
    } as never);
    stepExecutionsDataClient.getByIds.mockResolvedValue({
      items: [
        {
          document: { id: 'step-1', output: { reasoning: { summary: 'why' } } },
          index: '.workflows-step-executions',
          seqNo: 4,
          primaryTerm: 2,
        },
      ],
      missing: [],
    });

    const result = await client.getByIds(['output:step-1'], {
      sourceIncludes: ['value.reasoning'],
    });

    expect(esClient.mget).toHaveBeenCalledTimes(1);
    expect(esClient.mget).toHaveBeenCalledWith({
      docs: [
        {
          _index: NEWER_INDEX,
          _id: 'output:step-1',
          _source: { includes: ['value.reasoning'] },
        },
        {
          _index: OLDER_INDEX,
          _id: 'output:step-1',
          _source: { includes: ['value.reasoning'] },
        },
      ],
    });
    expect(esClient.search).toHaveBeenCalledWith({
      index: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
      ignore_unavailable: true,
      size: 1,
      seq_no_primary_term: true,
      _source: { includes: ['value.reasoning'] },
      query: { ids: { values: ['output:step-1'] } },
    });
    expect(stepExecutionsDataClient.getByIds).toHaveBeenCalledWith(['step-1'], {
      sourceIncludes: ['output.reasoning'],
    });
    expect(result.items[0]?.document.value).toEqual({ reasoning: { summary: 'why' } });
  });

  it('throws when the step client fails to read a payload', async () => {
    esClient.mget.mockResolvedValueOnce({
      docs: [
        {
          _index: NEWER_INDEX,
          _id: 'input:step-1',
          found: true,
          _source: {
            type: 'input',
            value: { a: 1 },
            size: 4,
            '@timestamp': '2026-01-01T00:00:00.000Z',
          },
        },
        { _index: OLDER_INDEX, _id: 'input:step-1', found: false },
        { _index: NEWER_INDEX, _id: 'output:step-2', found: false },
        { _index: OLDER_INDEX, _id: 'output:step-2', found: false },
      ],
    } as never);
    stepExecutionsDataClient.getByIds.mockRejectedValue(new Error('step store unavailable'));

    await expect(client.getByIds(['input:step-1', 'output:step-2'])).rejects.toThrow(
      'step store unavailable'
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('returns an empty bulk response without writing', async () => {
    await expect(client.bulkCreate({ documents: [] })).resolves.toEqual({
      items: [],
      errors: false,
    });
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('upserts input and output through the step execution client', async () => {
    stepExecutionsDataClient.bulk.mockResolvedValue({
      errors: false,
      items: [
        { id: 'step-1', result: 'updated' },
        { id: 'step-2', result: 'updated' },
      ],
    });

    const result = await client.bulkCreate({
      refresh: 'wait_for',
      documents: [
        { executionId: 'step-1', type: 'input', value: { a: 1 }, size: 8 },
        { executionId: 'step-2', type: 'output', value: { b: 2 }, size: 4 },
      ],
    });

    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(stepExecutionsDataClient.bulk).toHaveBeenCalledWith({
      refresh: 'wait_for',
      items: [
        { operation: 'upsert', document: { id: 'step-1', input: { a: 1 } } },
        { operation: 'upsert', document: { id: 'step-2', output: { b: 2 } } },
      ],
    });
    expect(result.errors).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual(['input:step-1', 'output:step-2']);
  });

  it('writes input and output of one step in a single upsert', async () => {
    stepExecutionsDataClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ id: 'step-1', result: 'updated' }],
    });

    const result = await client.bulkCreate({
      documents: [
        { executionId: 'step-1', type: 'input', value: { a: 1 }, size: 8 },
        { executionId: 'step-1', type: 'output', value: { b: 2 }, size: 4 },
      ],
    });

    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(stepExecutionsDataClient.bulk).toHaveBeenCalledWith({
      refresh: undefined,
      items: [
        {
          operation: 'upsert',
          document: { id: 'step-1', input: { a: 1 }, output: { b: 2 } },
        },
      ],
    });
    expect(result.errors).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual(['input:step-1', 'output:step-1']);
  });

  it('replaces an existing step payload instead of merging it', async () => {
    const stepIndex = '.workflows-step-executions';
    stepExecutionsDataClient.getByIds.mockResolvedValue({
      items: [
        {
          document: { id: 'step-1', input: { a: 1, b: 2 } },
          index: stepIndex,
        },
      ],
      missing: [],
    });
    esClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ update: { _id: 'step-1', _index: stepIndex, result: 'updated' } }],
    } as never);

    const result = await client.bulkCreate({
      documents: [{ executionId: 'step-1', type: 'input', value: { a: 3 }, size: 8 }],
    });

    expect(stepExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(esClient.bulk).toHaveBeenCalledWith({
      refresh: undefined,
      operations: [
        {
          update: {
            _index: stepIndex,
            _id: 'step-1',
            retry_on_conflict: 3,
          },
        },
        {
          script: {
            source:
              "if (params.containsKey('input')) { ctx._source.input = params.input; } if (params.containsKey('output')) { ctx._source.output = params.output; }",
            params: { input: { a: 3 } },
          },
        },
      ],
    });
    expect(result.errors).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual(['input:step-1']);
  });

  describe('when WRITE_IO_TO_STREAM is set', () => {
    beforeEach(() => {
      setWriteIoToStream(true);
    });

    it('creates documents on the IO data stream and skips the step client', async () => {
      esClient.bulk.mockResolvedValue({
        errors: false,
        items: [
          {
            create: {
              _id: 'input:step-1',
              _index: NEWER_INDEX,
              result: 'created',
            },
          },
        ],
      } as never);

      const result = await client.bulkCreate({
        refresh: 'wait_for',
        documents: [{ executionId: 'step-1', type: 'input', value: { a: 1 }, size: 8 }],
      });

      expect(stepExecutionsDataClient.bulk).not.toHaveBeenCalled();
      expect(stepExecutionsDataClient.getByIds).not.toHaveBeenCalled();
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
      expect(esClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          refresh: 'wait_for',
          operations: [
            {
              create: {
                _index: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
                _id: 'input:step-1',
              },
            },
            expect.objectContaining({
              id: 'input:step-1',
              executionId: 'step-1',
              type: 'input',
              value: { a: 1 },
              size: 8,
            }),
          ],
        })
      );
      expect(result.errors).toBe(false);
      expect(result.items.map((item) => item.id)).toEqual(['input:step-1']);
    });

    it('replaces the stored value when the create conflicts', async () => {
      esClient.bulk
        .mockResolvedValueOnce({
          errors: true,
          items: [
            {
              create: {
                _id: 'input:step-1',
                _index: NEWER_INDEX,
                error: { type: 'version_conflict_engine_exception', reason: 'exists' },
              },
            },
          ],
        } as never)
        .mockResolvedValueOnce({
          errors: false,
          items: [
            {
              update: {
                _id: 'input:step-1',
                _index: NEWER_INDEX,
                result: 'updated',
              },
            },
          ],
        } as never);

      const result = await client.bulkCreate({
        documents: [{ executionId: 'step-1', type: 'input', value: { a: 3 }, size: 8 }],
      });

      expect(esClient.bulk).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          operations: [
            {
              update: {
                _index: NEWER_INDEX,
                _id: 'input:step-1',
                retry_on_conflict: 3,
              },
            },
            {
              script: {
                source: 'ctx._source.value = params.value; ctx._source.size = params.size;',
                params: { value: { a: 3 }, size: 8 },
              },
            },
          ],
        })
      );
      expect(stepExecutionsDataClient.bulk).not.toHaveBeenCalled();
      expect(result.errors).toBe(false);
      expect(result.items[0]?.result).toBe('updated');
    });
  });
});
