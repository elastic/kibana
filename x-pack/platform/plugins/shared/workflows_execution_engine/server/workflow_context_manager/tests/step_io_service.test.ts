/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { JsonValue } from '@kbn/utility-types';
import { ExecutionStatus } from '@kbn/workflows';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { buildVariableStorageId, executionIoId, MAIN_VARIABLE_SCOPE } from '@kbn/workflows/server';
import type { ExecutionsIoClient } from '../../repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import type { StepExecutionRepository } from '../../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../../repositories/workflow_execution_repository';
import type { StepIoRef } from '../step_io_service';
import { StepIoService } from '../step_io_service';
import { WorkflowExecutionState } from '../workflow_execution_state';

/**
 * Builds a state + service pair backed by jest-mock repositories. Returns
 * the service under test plus the state so suites can seed step docs via
 * the existing `upsertStep` API.
 */
function buildHarness(opts: { maxBytes?: number } = {}) {
  const workflowExecutionRepository = {
    updateWorkflowExecution: jest.fn(),
    getWorkflowExecutionCancelState: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<WorkflowExecutionRepository>;

  const stepExecutionRepository = {
    bulkUpsert: jest.fn().mockResolvedValue(undefined),
    getStepExecutionsByIds: jest.fn().mockResolvedValue([]),
  } as unknown as jest.Mocked<StepExecutionRepository>;

  const fakeWorkflowExecution = {
    id: 'test-workflow-execution-id',
    workflowId: 'test-workflow-id',
    status: ExecutionStatus.RUNNING,
    startedAt: '2025-08-05T20:00:00.000Z',
    isTestRun: false,
  } as EsWorkflowExecution;

  const state = new WorkflowExecutionState(
    fakeWorkflowExecution,
    workflowExecutionRepository,
    stepExecutionRepository
  );
  const ioClient = {
    getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
    bulk: jest.fn().mockResolvedValue({ items: [], errors: false }),
  };
  const service = new StepIoService({
    ioClient: ioClient as unknown as ExecutionsIoClient,
    logger: loggerMock.create(),
    maxBytes: opts.maxBytes ?? Infinity,
  });

  return { state, service, stepExecutionRepository, workflowExecutionRepository, ioClient };
}

const storedIo = (type: 'input' | 'output', executionId: string, value: JsonValue | null) => ({
  id: executionIoId(type, executionId),
  executionId,
  type,
  value,
});

const ioGetResponse = (documents: Array<ReturnType<typeof storedIo>>) => ({
  items: documents.map((document) => ({ document })),
  missing: [] as string[],
});

/** Step document id plus the shared slot. Variable tests pass their own ids. */
const ref = (
  executionId: string,
  type: 'input' | 'output' | 'variable' = 'output',
  contextId: string = executionId
): StepIoRef => ({
  ioId: executionIoId(type, executionId),
  contextId,
  type,
});

const writeOutput = (
  service: StepIoService,
  executionId: string,
  value: JsonValue | null,
  sizeBytes?: number,
  contextId: string = executionId
) => {
  service.write({
    ioId: executionIoId('output', executionId),
    executionId,
    contextId,
    type: 'output',
    value,
    sizeBytes,
  });
};

const writeInput = (
  service: StepIoService,
  executionId: string,
  value: JsonValue | null,
  sizeBytes?: number,
  contextId: string = executionId
) => {
  service.write({
    ioId: executionIoId('input', executionId),
    executionId,
    contextId,
    type: 'input',
    value,
    sizeBytes,
  });
};

const readOutputs = (service: StepIoService, ids: string[]) =>
  service.readBatch(ids.map((id) => ref(id, 'output')));

const readInputs = (service: StepIoService, ids: string[]) =>
  service.readBatch(ids.map((id) => ref(id, 'input')));

describe('StepIoService', () => {
  describe('IO reads/writes', () => {
    it('returns a written output', async () => {
      const { service } = buildHarness();
      writeOutput(service, 'step-1', { hello: 'world' });
      expect(
        (await readOutputs(service, ['step-1'])).get(executionIoId('output', 'step-1'))
      ).toEqual({
        hello: 'world',
      });
    });

    it('returns a written input', async () => {
      const { service } = buildHarness();
      writeInput(service, 'step-1', { foo: 'bar' });
      expect((await readInputs(service, ['step-1'])).get(executionIoId('input', 'step-1'))).toEqual(
        { foo: 'bar' }
      );
    });

    it('keeps each variable assignment as its own document and caches the latest id', async () => {
      const { service, ioClient } = buildHarness();
      const storageId = buildVariableStorageId({
        workflowExecutionId: 'run-1',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'userId',
      });
      const contextId = `${MAIN_VARIABLE_SCOPE}:userId`;
      const firstId = '11111111-1111-4111-8111-111111111111';
      const latestId = '22222222-2222-4222-8222-222222222222';
      service.write({
        ioId: firstId,
        executionId: storageId,
        contextId,
        type: 'variable',
        value: 'alice',
      });
      service.write({
        ioId: latestId,
        executionId: storageId,
        contextId,
        type: 'variable',
        value: 'bob',
      });

      const variableRef = (ioId: string): StepIoRef => ({
        ioId,
        contextId,
        type: 'variable',
      });

      const live = await service.readBatch([variableRef(firstId), variableRef(latestId)]);
      expect(live.get(firstId)).toBe('alice');
      expect(live.get(latestId)).toBe('bob');
      expect(ioClient.getByIds).not.toHaveBeenCalled();

      await service.flush();
      expect((await service.readBatch([variableRef(latestId)])).get(latestId)).toBe('bob');
      expect(ioClient.getByIds).not.toHaveBeenCalled();

      ioClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              id: firstId,
              executionId: storageId,
              type: 'variable',
              value: 'alice',
            },
          },
        ],
        missing: [],
      });
      expect((await service.readBatch([variableRef(firstId)])).get(firstId)).toBe('alice');
      expect(ioClient.getByIds).toHaveBeenCalledWith([firstId]);

      // Fetching the older id replaces the shared slot, so the latest id misses.
      ioClient.getByIds.mockClear();
      ioClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              id: latestId,
              executionId: storageId,
              type: 'variable',
              value: 'bob',
            },
          },
        ],
        missing: [],
      });
      expect((await service.readBatch([variableRef(latestId)])).get(latestId)).toBe('bob');
      expect(ioClient.getByIds).toHaveBeenCalledWith([latestId]);
    });

    it('does not fetch missing IO documents again from the step repository', async () => {
      const { stepExecutionRepository } = buildHarness();
      const ioClient = {
        getByIds: jest.fn().mockResolvedValue({
          items: [
            {
              document: {
                id: 'output:step-1',
                executionId: 'step-1',
                type: 'output',
                value: { result: 'ok' },
              },
            },
          ],
          missing: ['output:missing'],
        }),
        bulk: jest.fn(),
      } as unknown as ExecutionsIoClient;
      const service = new StepIoService({
        ioClient,
        logger: loggerMock.create(),
      });

      const result = await readOutputs(service, ['step-1', 'missing']);

      expect(result).toEqual(new Map([[executionIoId('output', 'step-1'), { result: 'ok' }]]));
      expect(ioClient.getByIds).toHaveBeenCalledWith(['output:step-1', 'output:missing']);
      expect(stepExecutionRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
    });

    it('keeps a written input and output on the service', async () => {
      const { service, ioClient } = buildHarness();
      writeInput(service, 'step-1', { foo: 'bar' });
      writeOutput(service, 'step-1', { result: 'ok' });

      expect((await readInputs(service, ['step-1'])).get(executionIoId('input', 'step-1'))).toEqual(
        { foo: 'bar' }
      );
      expect(
        (await readOutputs(service, ['step-1'])).get(executionIoId('output', 'step-1'))
      ).toEqual({ result: 'ok' });
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });

    it('omits IO that was never written', async () => {
      const { service } = buildHarness();
      expect(
        (await readOutputs(service, ['missing'])).has(executionIoId('output', 'missing'))
      ).toBe(false);
      expect((await readInputs(service, ['missing'])).has(executionIoId('input', 'missing'))).toBe(
        false
      );
    });

    it('distinguishes a null output from a missing output', async () => {
      const { service } = buildHarness();
      writeOutput(service, 'step-1', null);
      expect(
        (await readOutputs(service, ['step-1'])).get(executionIoId('output', 'step-1'))
      ).toBeNull();
    });

    it('returns a state output the LRU refused without fetching', async () => {
      const { service, stepExecutionRepository } = buildHarness({ maxBytes: 0 });
      writeOutput(service, 'step-1', { big: 'x'.repeat(100) });
      // Not flushed yet, so state still holds the output.
      expect(
        (await readOutputs(service, ['step-1'])).get(executionIoId('output', 'step-1'))
      ).toEqual({
        big: 'x'.repeat(100),
      });
      expect(stepExecutionRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
    });
  });

  describe('getOutputSizeStats', () => {
    it('records the measured size of written outputs', () => {
      const { service } = buildHarness();
      writeOutput(service, 'step-1', { result: 'ok' }, 12);

      expect(service.getOutputSizeStats()).toEqual({ totalBytes: 12, stepCount: 1 });
    });

    it('does not record a size when the caller measured none', () => {
      const { service } = buildHarness();
      writeOutput(service, 'step-1', null);

      expect(service.getOutputSizeStats()).toEqual({ totalBytes: 0, stepCount: 0 });
    });

    it('replaces the recorded size when an output is rewritten', () => {
      const { service } = buildHarness();
      writeOutput(service, 'step-1', { v: 1 }, 10);
      writeOutput(service, 'step-1', { v: 2 }, 25);

      expect(service.getOutputSizeStats()).toEqual({ totalBytes: 25, stepCount: 1 });
    });

    it('ignores negative or non-finite sizes', () => {
      const { service } = buildHarness();
      writeOutput(service, 'step-1', { ok: true }, -1);
      writeOutput(service, 'step-1', { ok: true }, NaN);
      writeOutput(service, 'step-1', { ok: true }, Infinity);

      expect(service.getOutputSizeStats()).toEqual({ totalBytes: 0, stepCount: 0 });
    });

    it('does not record input sizes', () => {
      const { service } = buildHarness();
      writeInput(service, 'step-1', { in: true }, 50);

      expect(service.getOutputSizeStats()).toEqual({ totalBytes: 0, stepCount: 0 });
    });
  });

  describe('accessibility-keyed cache', () => {
    it('overwrites the same contextId when a newer execution writes', async () => {
      const { service, stepExecutionRepository } = buildHarness();
      writeOutput(service, 'exec-old', { v: 'old' }, undefined, 'process');
      writeOutput(service, 'exec-new', { v: 'new' }, undefined, 'process');

      expect(
        (await service.readBatch([ref('exec-new', 'output', 'process')])).get(
          executionIoId('output', 'exec-new')
        )
      ).toEqual({ v: 'new' });
      expect(stepExecutionRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
    });

    it('misses when contextId matches but executionId does not (rehydrates by id)', async () => {
      const { service, ioClient } = buildHarness();
      writeOutput(service, 'exec-new', { v: 'new' }, undefined, 'process');
      ioClient.getByIds.mockResolvedValue(
        ioGetResponse([storedIo('output', 'exec-old', { v: 'old' })])
      );

      expect(
        (await service.readBatch([ref('exec-old', 'output', 'process')])).get(
          executionIoId('output', 'exec-old')
        )
      ).toEqual({ v: 'old' });
      expect(ioClient.getByIds).toHaveBeenCalledWith(['output:exec-old']);

      // The older document replaced the shared slot. The newer write is still live.
      ioClient.getByIds.mockClear();
      expect(
        (await service.readBatch([ref('exec-new', 'output', 'process')])).get(
          executionIoId('output', 'exec-new')
        )
      ).toEqual({ v: 'new' });
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });

    it('keeps parallel branches with different contextIds isolated', async () => {
      const { service, stepExecutionRepository } = buildHarness();
      writeOutput(service, 'exec-b0', { branch: 0 }, undefined, 'process|fanOut=p1|branch=0');
      writeOutput(service, 'exec-b1', { branch: 1 }, undefined, 'process|fanOut=p1|branch=1');

      const batch = await service.readBatch([
        ref('exec-b0', 'output', 'process|fanOut=p1|branch=0'),
        ref('exec-b1', 'output', 'process|fanOut=p1|branch=1'),
      ]);
      expect(batch.get(executionIoId('output', 'exec-b0'))).toEqual({ branch: 0 });
      expect(batch.get(executionIoId('output', 'exec-b1'))).toEqual({ branch: 1 });
      expect(stepExecutionRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
    });

    it('prefers an unflushed rewrite over the value already in the cache', async () => {
      const { service, ioClient } = buildHarness();
      writeOutput(service, 'a', { from: 'cache' }, 4, 'ctx-a');
      await service.flush();
      writeOutput(service, 'a', { from: 'live' }, 4, 'ctx-a');

      expect(
        (await service.readBatch([ref('a', 'output', 'ctx-a')])).get(executionIoId('output', 'a'))
      ).toEqual({
        from: 'live',
      });
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });
  });

  describe('readBatch', () => {
    it('fetches uncached outputs and keeps a fitting output in the LRU', async () => {
      const { service, ioClient } = buildHarness();
      ioClient.getByIds.mockResolvedValue(ioGetResponse([storedIo('output', 'a', { v: 1 })]));

      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual({
        v: 1,
      });
      expect(ioClient.getByIds).toHaveBeenCalledWith(['output:a']);

      ioClient.getByIds.mockClear();
      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual({
        v: 1,
      });
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });

    it('does not fetch an output that is already cached', async () => {
      const { service, stepExecutionRepository } = buildHarness();
      writeOutput(service, 'a', { v: 1 });
      await service.flush();

      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual({
        v: 1,
      });
      expect(stepExecutionRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
    });

    it('does not fetch an output that is still queued', async () => {
      const { service, ioClient } = buildHarness();
      writeOutput(service, 'a', { v: 1 });

      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual({
        v: 1,
      });
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });

    it('does not call the repository for an empty id list', async () => {
      const { service, stepExecutionRepository } = buildHarness();

      await readOutputs(service, []);

      expect(stepExecutionRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
    });

    it('returns a stored null output and keeps that null cached', async () => {
      const { service, ioClient } = buildHarness();
      ioClient.getByIds.mockResolvedValue(ioGetResponse([storedIo('output', 'a', null)]));

      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toBeNull();

      ioClient.getByIds.mockClear();
      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toBeNull();
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });

    it('omits documents the repository does not return', async () => {
      const { service } = buildHarness();

      expect((await readOutputs(service, ['ghost'])).has(executionIoId('output', 'ghost'))).toBe(
        false
      );
    });

    it('does not overwrite an output that was written while the fetch was in flight', async () => {
      const { service, ioClient } = buildHarness();
      ioClient.getByIds.mockImplementation(async () => {
        writeOutput(service, 'a', { fresh: true });
        return ioGetResponse([storedIo('output', 'a', { stale: true })]);
      });

      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual({
        fresh: true,
      });
    });

    it('returns an oversized output in the map and leaves it out of the LRU', async () => {
      const { service, ioClient } = buildHarness({ maxBytes: 0 });
      ioClient.getByIds.mockResolvedValue(ioGetResponse([storedIo('output', 'a', { v: 'a' })]));

      expect((await readOutputs(service, ['a'])).get(executionIoId('output', 'a'))).toEqual({
        v: 'a',
      });

      ioClient.getByIds.mockClear();
      await readOutputs(service, ['a']);
      expect(ioClient.getByIds).toHaveBeenCalledWith(['output:a']);
    });

    it('keeps an output a sibling cached during the fetch when this batch evicts it', async () => {
      // 9-byte entries fit under an uncapped admit rule; five more push the first out of a 45-byte LRU.
      const { service, ioClient } = buildHarness({ maxBytes: 45 });
      const others = ['b', 'c', 'd', 'e', 'f'].map((id) => storedIo('output', id, { v: 'b' }));
      ioClient.getByIds.mockImplementation(async () => {
        writeOutput(service, 'a', { v: 'cached' }, 9);
        return ioGetResponse([storedIo('output', 'a', { v: 'from-es' }), ...others]);
      });

      const batch = await readOutputs(service, ['a', 'b', 'c', 'd', 'e', 'f']);

      expect(batch.get(executionIoId('output', 'a'))).toEqual({ v: 'cached' });
      expect(batch.get(executionIoId('output', 'b'))).toEqual({ v: 'b' });
    });

    it('keeps a cache hit written during the fetch even when ES omits that id', async () => {
      // Same race as above, but the fetch never returns `a` (not persisted yet).
      // The result must still copy `a` from the write that landed during the fetch.
      const { service, ioClient } = buildHarness({ maxBytes: 45 });
      ioClient.getByIds.mockImplementation(async () => {
        writeOutput(service, 'a', { v: 'cached' }, 9);
        return ioGetResponse(
          ['b', 'c', 'd', 'e', 'f'].map((id) => storedIo('output', id, { v: 'b' }))
        );
      });

      const batch = await readOutputs(service, ['a', 'b', 'c', 'd', 'e', 'f']);

      expect(batch.get(executionIoId('output', 'a'))).toEqual({ v: 'cached' });
      expect(batch.get(executionIoId('output', 'b'))).toEqual({ v: 'b' });
    });

    it('keeps a resident output in the returned map when the same batch evicts it', async () => {
      const { service, ioClient } = buildHarness({ maxBytes: 45 });
      writeOutput(service, 'a', { v: 'a' }, 9);
      await service.flush();
      const siblings = new Map(
        ['b', 'c', 'd', 'e', 'f'].map((id) => [executionIoId('output', id), { v: 'b' }])
      );
      ioClient.getByIds.mockImplementation(async (ids: string[]) =>
        ioGetResponse(
          ids.flatMap((id) => {
            const value = siblings.get(id);
            if (!value) {
              return [];
            }
            return [storedIo('output', id.slice('output:'.length), value)];
          })
        )
      );

      const batch = await readOutputs(service, ['a', 'b', 'c', 'd', 'e', 'f']);

      expect(ioClient.getByIds).toHaveBeenCalledTimes(1);
      expect(batch.get(executionIoId('output', 'a'))).toEqual({ v: 'a' });
      expect(batch.get(executionIoId('output', 'b'))).toEqual({ v: 'b' });

      ioClient.getByIds.mockClear();
      const again = await readOutputs(service, ['a', 'b']);
      expect(again.get(executionIoId('output', 'b'))).toEqual({ v: 'b' });
      expect(ioClient.getByIds).toHaveBeenCalledWith(['output:a']);
    });

    it('fetches an input that was flushed and did not fit the cache', async () => {
      const { service, ioClient } = buildHarness({ maxBytes: 0 });
      writeInput(service, 'a', { items: [1] });
      await service.flush();
      ioClient.getByIds.mockResolvedValue(ioGetResponse([storedIo('input', 'a', { items: [1] })]));

      expect((await readInputs(service, ['a'])).get(executionIoId('input', 'a'))).toEqual({
        items: [1],
      });
      expect(ioClient.getByIds).toHaveBeenCalledWith(['input:a']);
    });

    it('serves a flushed input from the LRU when it fits', async () => {
      const { service, ioClient } = buildHarness();
      writeInput(service, 'foreach', { items: [1, 2, 3] }, 24);
      await service.flush();

      expect(
        (await readInputs(service, ['foreach'])).get(executionIoId('input', 'foreach'))
      ).toEqual({ items: [1, 2, 3] });
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });
  });
});

describe('StepIoService flush', () => {
  const write = (service: StepIoService, executionId: string) => {
    service.write({
      ioId: executionIoId('output', executionId),
      executionId,
      contextId: executionId,
      type: 'output',
      value: { id: executionId },
    });
  };

  it('stores a payload written while a create is in flight', async () => {
    const created: string[][] = [];
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async (request: { items: Array<{ document: { id: string } }> }) => {
          created.push(request.items.map((item) => item.document.id));
          if (created.length === 1) {
            write(service, 'later');
          }
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    write(service, 'first');
    await service.flush();

    expect(created).toEqual([
      [executionIoId('output', 'first')],
      [executionIoId('output', 'later')],
    ]);
  });

  it('reads a payload that left pending for the in-flight create', async () => {
    let resolveCreate: ((value: { items: []; errors: false }) => void) | undefined;
    const getByIds = jest.fn();
    const service = new StepIoService({
      ioClient: {
        getByIds,
        bulk: jest.fn(
          () =>
            new Promise<{ items: []; errors: false }>((resolve) => {
              resolveCreate = resolve;
            })
        ),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    // While bulk is in flight, liveIo (inFlightIo) still wins over the LRU.
    service.write({
      ioId: executionIoId('input', 'first'),
      executionId: 'first',
      contextId: 'first',
      type: 'input',
      value: { id: 'first' },
    });
    const flushPromise = service.flush();
    await Promise.resolve();

    expect(
      (await service.readBatch([ref('first', 'input')])).get(executionIoId('input', 'first'))
    ).toEqual({ id: 'first' });
    expect(getByIds).not.toHaveBeenCalled();

    resolveCreate!({ items: [], errors: false });
    await flushPromise;
  });

  it('does not retry a create that failed', async () => {
    let calls = 0;
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async () => {
          calls += 1;
          write(service, 'later');
          return { items: [], errors: true };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    write(service, 'first');
    await expect(service.flush()).rejects.toThrow('Failed to store step input or output');
    expect(calls).toBe(1);
  });

  it('includes the create failure in the flush error', async () => {
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async () => ({
          errors: true,
          items: [
            {
              id: 'output:a',
              index: 'idx',
              error: { type: 'mapper_parsing_exception', reason: 'failed to parse' },
            },
          ],
        })),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    service.write({
      ioId: executionIoId('output', 'a'),
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: { ok: true },
    });

    await expect(service.flush()).rejects.toThrow(
      'output:a mapper_parsing_exception: failed to parse'
    );
  });

  it('keeps an unsent payload when an earlier create fails and does not resend the failed one', async () => {
    const created: string[][] = [];
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async (request: { items: Array<{ document: { id: string } }> }) => {
          created.push(request.items.map((item) => item.document.id));
          if (created.length === 1) {
            return { items: [], errors: true };
          }
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });
    const fiftyMb = 50 * 1024 * 1024;

    service.write({
      ioId: executionIoId('output', 'a'),
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: null,
      sizeBytes: fiftyMb,
    });
    service.write({
      ioId: executionIoId('output', 'b'),
      executionId: 'b',
      contextId: 'b',
      type: 'output',
      value: null,
      sizeBytes: fiftyMb,
    });

    await expect(service.flush()).rejects.toThrow('Failed to store step input or output');
    await service.flush();

    expect(created).toEqual([[executionIoId('output', 'a')], [executionIoId('output', 'b')]]);
  });

  it('stores a newer write of a payload that was replaced while its create was in flight', async () => {
    const created: Array<Array<unknown>> = [];
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async (request: { items: Array<{ document: { value: unknown } }> }) => {
          created.push(request.items.map((item) => item.document.value));
          if (created.length === 1) {
            service.write({
              ioId: executionIoId('output', 'first'),
              executionId: 'first',
              contextId: 'first',
              type: 'output',
              value: { id: 'replaced' },
            });
          }
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    write(service, 'first');
    await service.flush();

    expect(created).toEqual([[{ id: 'first' }], [{ id: 'replaced' }]]);
  });

  it('sends payloads that fit in one create together', async () => {
    const created: string[][] = [];
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async (request: { items: Array<{ document: { id: string } }> }) => {
          created.push(request.items.map((item) => item.document.id));
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });
    const thirtyMb = 30 * 1024 * 1024;

    service.write({
      ioId: executionIoId('output', 'a'),
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: null,
      sizeBytes: thirtyMb,
    });
    service.write({
      ioId: executionIoId('output', 'b'),
      executionId: 'b',
      contextId: 'b',
      type: 'output',
      value: null,
      sizeBytes: thirtyMb,
    });
    await service.flush();

    expect(created).toEqual([[executionIoId('output', 'a'), executionIoId('output', 'b')]]);
  });

  it('splits a flush so one create stays within 80MB', async () => {
    const created: string[][] = [];
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async (request: { items: Array<{ document: { id: string } }> }) => {
          created.push(request.items.map((item) => item.document.id));
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });
    const fiftyMb = 50 * 1024 * 1024;

    service.write({
      ioId: executionIoId('output', 'a'),
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: null,
      sizeBytes: fiftyMb,
    });
    service.write({
      ioId: executionIoId('output', 'b'),
      executionId: 'b',
      contextId: 'b',
      type: 'output',
      value: null,
      sizeBytes: fiftyMb,
    });
    await service.flush();

    expect(created).toEqual([[executionIoId('output', 'a')], [executionIoId('output', 'b')]]);
  });

  it('sends a single payload larger than 80MB once', async () => {
    const created: string[][] = [];
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulk: jest.fn(async (request: { items: Array<{ document: { id: string } }> }) => {
          created.push(request.items.map((item) => item.document.id));
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    service.write({
      ioId: executionIoId('output', 'big'),
      executionId: 'big',
      contextId: 'big',
      type: 'output',
      value: null,
      sizeBytes: 90 * 1024 * 1024,
    });
    await service.flush();

    expect(created).toEqual([[executionIoId('output', 'big')]]);
  });
});
