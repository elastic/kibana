/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import { getExecutionsByIds } from './get_executions_by_ids';

describe('getExecutionsByIds', () => {
  const DEFAULT_INDEX = '.workflows-executions';

  const createSetup = () => ({
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    logger: loggerMock.create(),
  });

  it('returns empty arrays without calling ES for empty ids', async () => {
    const { esClient, logger } = createSetup();

    const result = await getExecutionsByIds({
      esClient,
      ids: [],
      defaultIndex: DEFAULT_INDEX,
      logger,
    });

    expect(result.items).toEqual([]);
    expect(result.missing).toEqual([]);
    expect(esClient.mget).not.toHaveBeenCalled();
  });

  it('partitions found docs into items and not-found into missing', async () => {
    const { esClient, logger } = createSetup();
    esClient.mget.mockResolvedValue({
      docs: [
        { _id: 'a', _index: DEFAULT_INDEX, found: true, _source: { id: 'a' } },
        { _id: 'b', _index: DEFAULT_INDEX, found: false },
        { _id: 'c', _index: DEFAULT_INDEX, found: true, _source: { id: 'c' } },
      ],
    } as never);

    const result = await getExecutionsByIds({
      esClient,
      ids: ['a', 'b', 'c'],
      defaultIndex: DEFAULT_INDEX,
      logger,
    });

    expect(result.items.map((i) => i.document.id)).toEqual(['a', 'c']);
    expect(result.missing).toEqual(['b']);
  });

  it('puts all ids in missing when none are found', async () => {
    const { esClient, logger } = createSetup();
    esClient.mget.mockResolvedValue({
      docs: [
        { _id: 'x', _index: DEFAULT_INDEX, found: false },
        { _id: 'y', _index: DEFAULT_INDEX, found: false },
      ],
    } as never);

    const result = await getExecutionsByIds({
      esClient,
      ids: ['x', 'y'],
      defaultIndex: DEFAULT_INDEX,
      logger,
    });

    expect(result.items).toHaveLength(0);
    expect(result.missing).toEqual(['x', 'y']);
  });

  it('every requested id appears in exactly one of items or missing', async () => {
    const { esClient, logger } = createSetup();
    esClient.mget.mockResolvedValue({
      docs: [
        { _id: 'a', _index: DEFAULT_INDEX, found: true, _source: { id: 'a' } },
        { _id: 'b', _index: DEFAULT_INDEX, found: false },
        { _id: 'c', _index: DEFAULT_INDEX, found: true, _source: { id: 'c' } },
        { _id: 'd', _index: DEFAULT_INDEX, found: false },
      ],
    } as never);

    const ids = ['a', 'b', 'c', 'd'];
    const result = await getExecutionsByIds({ esClient, ids, defaultIndex: DEFAULT_INDEX, logger });

    const foundIds = result.items.map((i) => i.document.id);
    const allReturned = [...foundIds, ...result.missing].sort();
    expect(allReturned).toEqual([...ids].sort());
    expect(new Set(allReturned).size).toBe(ids.length);
  });

  it('returns calculated input and output ids when the stored document has neither', async () => {
    const { esClient, logger } = createSetup();
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'exec-1',
          _index: DEFAULT_INDEX,
          found: true,
          _source: { status: 'completed' },
        },
      ],
    } as never);

    const result = await getExecutionsByIds<{
      id: string;
      status: string;
      inputId: string;
      outputId: string;
    }>({
      esClient,
      ids: ['exec-1'],
      defaultIndex: DEFAULT_INDEX,
      logger,
      stampExecutionIoIds: true,
    });

    expect(result.items[0].document).toEqual(
      expect.objectContaining({
        id: 'exec-1',
        status: 'completed',
        inputId: 'input:exec-1',
        outputId: 'output:exec-1',
      })
    );
  });

  it('fills document.id from _id when sourceIncludes omitted id', async () => {
    const { esClient, logger } = createSetup();
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'step-1',
          _index: DEFAULT_INDEX,
          found: true,
          _seq_no: 7,
          _primary_term: 1,
          _source: { spaceId: 'default', status: 'waiting_for_input' },
        },
      ],
    } as never);

    const result = await getExecutionsByIds<{
      id: string;
      spaceId: string;
      status: string;
    }>({
      esClient,
      ids: ['step-1'],
      defaultIndex: DEFAULT_INDEX,
      options: { sourceIncludes: ['spaceId', 'status'] },
      logger,
      stampExecutionIoIds: true,
    });

    expect(result.items).toEqual([
      expect.objectContaining({
        document: {
          spaceId: 'default',
          status: 'waiting_for_input',
          id: 'step-1',
          inputId: 'input:step-1',
          outputId: 'output:step-1',
        },
        seqNo: 7,
        primaryTerm: 1,
      }),
    ]);
    expect(result.missing).toEqual([]);
  });

  it('throws on per-document mget errors like unavailable_shards_exception instead of treating them as missing', async () => {
    const { esClient, logger } = createSetup();
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'child-1',
          _index: DEFAULT_INDEX,
          error: {
            type: 'unavailable_shards_exception',
            reason: '[.workflows-executions][0] primary shard is not active',
          },
        },
      ],
    } as never);

    await expect(
      getExecutionsByIds({
        esClient,
        ids: ['child-1'],
        defaultIndex: DEFAULT_INDEX,
        logger,
      })
    ).rejects.toThrow('Failed to read execution child-1');
  });

  it('treats index_not_found_exception per-document errors as missing', async () => {
    const { esClient, logger } = createSetup();
    esClient.mget.mockResolvedValue({
      docs: [
        {
          _id: 'exec-missing-index',
          _index: DEFAULT_INDEX,
          error: {
            type: 'index_not_found_exception',
            reason: 'no such index [.workflows-executions]',
          },
        },
      ],
    } as never);

    const result = await getExecutionsByIds({
      esClient,
      ids: ['exec-missing-index'],
      defaultIndex: DEFAULT_INDEX,
      logger,
    });

    expect(result.items).toEqual([]);
    expect(result.missing).toEqual(['exec-missing-index']);
  });
});
