/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { JsonValue } from '@kbn/utility-types';
import { executionIoId } from '@kbn/workflows/server';
import type { ExecutionsIoClient } from '../../repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import type { StepIoRef } from '../step_io_service';
import { StepIoService } from '../step_io_service';

const ref = (executionId: string): StepIoRef => ({
  executionId,
  contextId: executionId,
  type: 'output',
});

const readOutputs = (service: StepIoService, ids: string[]) => service.readBatch(ids.map(ref));

const buildService = (
  maxBytes: number,
  docs: Array<{ id: string; output: unknown }>,
  maxEntryBytes: number = Infinity
) => {
  const stepRepository = {
    getStepExecutionsByIds: jest.fn().mockResolvedValue(docs),
  };
  return {
    service: new StepIoService({
      ioClient: {
        getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
        bulkCreate: jest.fn().mockResolvedValue({ items: [], errors: false }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
      maxBytes,
      maxEntryBytes,
    }),
    stepRepository,
  };
};

describe('StepIoService cache budget', () => {
  it('returns every output and keeps only what fits in the LRU', async () => {
    // {"v":"a"} is 9 bytes; six of them exceed a 45-byte cache budget.
    const output = { v: 'a' };
    const docs = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, output }));
    const { service, stepRepository } = buildService(45, docs);

    const batch = await readOutputs(
      service,
      docs.map((doc) => doc.id)
    );

    for (const doc of docs) {
      expect(batch.get(executionIoId('output', doc.id))).toEqual(output);
    }

    stepRepository.getStepExecutionsByIds.mockClear();
    await readOutputs(
      service,
      docs.map((doc) => doc.id)
    );
    const refetched = stepRepository.getStepExecutionsByIds.mock.calls[0]?.[0] ?? [];
    expect(refetched.length).toBeGreaterThan(0);
    expect(refetched.length).toBeLessThan(docs.length);
  });

  it('does not cache an output larger than minPayloadSize', async () => {
    const output = { v: 'a'.repeat(30) };
    const { service, stepRepository } = buildService(10_000, [{ id: 'a', output }], 9);

    expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual(output);

    stepRepository.getStepExecutionsByIds.mockClear();
    await readOutputs(service, ['a']);

    expect(stepRepository.getStepExecutionsByIds).toHaveBeenCalledWith(['a'], ['id', 'output']);
  });

  it('does not cache a fresh write that exceeds minPayloadSize but fits the budget', async () => {
    const output = { v: 'a'.repeat(30) } as JsonValue;
    const { service, stepRepository } = buildService(10_000, [{ id: 'a', output }], 9);

    service.write({
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: output,
      sizeBytes: 50,
    });

    expect(service.getResidentOutputStats()).toEqual({
      liveOutputs: 0,
      cacheEntries: 0,
      cacheBytes: 0,
    });

    stepRepository.getStepExecutionsByIds.mockClear();
    expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual(output);
    expect(stepRepository.getStepExecutionsByIds).toHaveBeenCalledWith(['a'], ['id', 'output']);

    stepRepository.getStepExecutionsByIds.mockClear();
    expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual(output);
    expect(stepRepository.getStepExecutionsByIds).toHaveBeenCalledWith(['a'], ['id', 'output']);
  });

  it('returns an output that cannot fit and fetches it again afterwards', async () => {
    const { service, stepRepository } = buildService(0, [{ id: 'a', output: { v: 1 } }]);

    expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual({ v: 1 });

    stepRepository.getStepExecutionsByIds.mockClear();
    await readOutputs(service, ['a']);

    expect(stepRepository.getStepExecutionsByIds).toHaveBeenCalledWith(['a'], ['id', 'output']);
  });

  it('keeps an empty output that fits the budget', async () => {
    const { service, stepRepository } = buildService(100, [{ id: 'a', output: null }]);

    expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toBeNull();

    stepRepository.getStepExecutionsByIds.mockClear();
    expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toBeNull();
    expect(stepRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
  });

  it('reports execution-wide output sizes regardless of eviction', () => {
    const { service } = buildService(100, []);

    service.write({
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: { v: 1 } as JsonValue,
      sizeBytes: 90,
    });
    service.write({
      executionId: 'b',
      contextId: 'b',
      type: 'output',
      value: { v: 2 } as JsonValue,
      sizeBytes: 90,
    });
    service.write({
      executionId: 'c',
      contextId: 'c',
      type: 'output',
      value: { v: 3 } as JsonValue,
    });

    expect(service.getOutputSizeStats()).toEqual({ totalBytes: 180, stepCount: 2 });
  });
});
