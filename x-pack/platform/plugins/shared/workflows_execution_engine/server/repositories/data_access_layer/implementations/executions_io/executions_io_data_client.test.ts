/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionsIoDataClient } from './executions_io_data_client';
import type { StepExecutionIoStore } from './executions_io_data_client';
import type { EsExecutionIo } from './types';
import type { DataClient, GetExecutionsByIdsResponse } from '../../types';

describe('ExecutionsIoDataClient', () => {
  let streamClient: { getByIds: jest.Mock; bulk: jest.Mock };
  let stepExecutionsDataClient: { getByIds: jest.Mock };
  let client: ExecutionsIoDataClient;

  beforeEach(() => {
    streamClient = {
      getByIds: jest.fn(async (ids: string[]) => ({ items: [], missing: ids })),
      bulk: jest.fn().mockResolvedValue({ items: [], errors: false }),
    };
    stepExecutionsDataClient = {
      getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
    };
    client = new ExecutionsIoDataClient({
      streamClient: streamClient as unknown as Pick<DataClient<EsExecutionIo>, 'getByIds' | 'bulk'>,
      stepExecutionsDataClient: stepExecutionsDataClient as unknown as StepExecutionIoStore,
    });
  });

  it('returns an empty result without reading the stream or the step client', async () => {
    await expect(client.getByIds([])).resolves.toEqual({ items: [], missing: [] });
    expect(streamClient.getByIds).not.toHaveBeenCalled();
    expect(stepExecutionsDataClient.getByIds).not.toHaveBeenCalled();
  });

  it('returns stream hits and normalizes missing size and executionId', async () => {
    streamClient.getByIds.mockResolvedValue({
      items: [
        {
          document: {
            id: 'input:step-1',
            type: 'input',
            value: { a: 1 },
            '@timestamp': '2026-01-01T00:00:00.000Z',
          } as unknown as EsExecutionIo,
          index: '.ds-io-000002',
          seqNo: 3,
          primaryTerm: 1,
        },
      ],
      missing: [],
    } satisfies GetExecutionsByIdsResponse<EsExecutionIo>);

    const result = await client.getByIds(['input:step-1']);

    expect(streamClient.getByIds).toHaveBeenCalledWith(['input:step-1'], undefined);
    expect(stepExecutionsDataClient.getByIds).not.toHaveBeenCalled();
    expect(result.missing).toEqual([]);
    expect(result.items[0]?.document).toEqual({
      id: 'input:step-1',
      executionId: 'step-1',
      type: 'input',
      value: { a: 1 },
      size: 0,
      '@timestamp': '2026-01-01T00:00:00.000Z',
    });
  });

  it('reads input and output from the step client when the stream misses', async () => {
    streamClient.getByIds.mockResolvedValue({
      items: [],
      missing: ['input:step-1', 'output:step-1', 'output:run-1'],
    });
    stepExecutionsDataClient.getByIds.mockImplementation(async (ids: string[]) => ({
      items: ids.includes('step-1')
        ? [
            {
              document: { id: 'step-1', input: { a: 1 }, output: { b: 2 } },
              index: '.workflows-step-executions',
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
    expect(result.missing).toEqual(['output:run-1']);
    expect(result.items[0]?.document).toEqual({
      id: 'input:step-1',
      executionId: 'step-1',
      type: 'input',
      value: { a: 1 },
      '@timestamp': '',
    });
    expect(result.items[1]?.document).toEqual({
      id: 'output:step-1',
      executionId: 'step-1',
      type: 'output',
      value: { b: 2 },
      '@timestamp': '',
    });
  });

  it('does not read variable payloads from the step client', async () => {
    streamClient.getByIds.mockResolvedValue({
      items: [],
      missing: ['variable:run-1:main:foo'],
    });

    const result = await client.getByIds(['variable:run-1:main:foo']);

    expect(stepExecutionsDataClient.getByIds).not.toHaveBeenCalled();
    expect(result.items).toEqual([]);
    expect(result.missing).toEqual(['variable:run-1:main:foo']);
  });

  it('throws when the step client fails to read a payload', async () => {
    streamClient.getByIds.mockResolvedValue({
      items: [
        {
          document: {
            id: 'input:step-1',
            executionId: 'step-1',
            type: 'input',
            value: { a: 1 },
            size: 4,
            '@timestamp': '2026-01-01T00:00:00.000Z',
          },
          index: '.ds-io-000002',
        },
      ],
      missing: ['output:step-2'],
    });
    stepExecutionsDataClient.getByIds.mockRejectedValue(new Error('step store unavailable'));

    await expect(client.getByIds(['input:step-1', 'output:step-2'])).rejects.toThrow(
      'step store unavailable'
    );
  });

  it('delegates bulk to the stream client', async () => {
    const request = {
      refresh: 'wait_for' as const,
      items: [
        {
          operation: 'upsert' as const,
          document: {
            id: 'input:step-1',
            executionId: 'step-1',
            type: 'input' as const,
            value: { a: 1 },
            size: 8,
            '@timestamp': '2026-01-01T00:00:00.000Z',
          },
        },
      ],
    };
    streamClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ id: 'input:step-1', index: '.ds-io-000002', result: 'created' }],
    });

    await expect(client.bulk(request)).resolves.toEqual({
      errors: false,
      items: [{ id: 'input:step-1', index: '.ds-io-000002', result: 'created' }],
    });
    expect(streamClient.bulk).toHaveBeenCalledWith(request);
  });
});
