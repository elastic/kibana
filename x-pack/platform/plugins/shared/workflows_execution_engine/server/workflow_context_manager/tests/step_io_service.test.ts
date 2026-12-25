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
import { executionIoId } from '@kbn/workflows/server';
import type { ExecutionsIoClient } from '../../repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import { WorkflowExecutionStorageStoppedError } from '../../repositories/data_access_layer/implementations/workflow_execution_storage_stopped_error';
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
function buildHarness(opts: { maxBytes?: number; maxEntryBytes?: number } = {}) {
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
    bulkCreate: jest.fn().mockResolvedValue({ items: [], errors: false }),
  };
  const service = new StepIoService({
    ioClient: ioClient as unknown as ExecutionsIoClient,
    logger: loggerMock.create(),
    maxBytes: opts.maxBytes ?? Infinity,
    maxEntryBytes: opts.maxEntryBytes ?? Infinity,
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

/** Default: contextId equals executionId (unique slot per write in simple tests). */
const ref = (
  executionId: string,
  contextId: string = executionId,
  type: 'input' | 'output' = 'output'
): StepIoRef => ({
  executionId,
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
    executionId,
    contextId,
    type: 'input',
    value,
    sizeBytes,
  });
};

const readOutputs = (
  service: StepIoService,
  ids: string[],
  contextIdFor: (id: string) => string = (id) => id
) => service.readBatch(ids.map((id) => ref(id, contextIdFor(id), 'output')));

const readInputs = (service: StepIoService, ids: string[]) =>
  service.readBatch(ids.map((id) => ref(id, id, 'input')));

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
        bulkCreate: jest.fn(),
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

    it('counts an output loaded from storage when this process has not written it', async () => {
      const { service, ioClient } = buildHarness();
      ioClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              ...storedIo('output', 'step-1', { result: 'ok' }),
              size: 40,
            },
          },
        ],
        missing: [],
      });

      await readOutputs(service, ['step-1']);

      expect(service.getOutputSizeStats()).toEqual({ totalBytes: 40, stepCount: 1 });
    });

    it('keeps the size measured on write when the stored output is read again', async () => {
      const { service, ioClient } = buildHarness({ maxBytes: 0 });
      writeOutput(service, 'step-1', { result: 'ok' }, 12);
      await service.flush();
      ioClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              ...storedIo('output', 'step-1', { result: 'ok' }),
              size: 99,
            },
          },
        ],
        missing: [],
      });

      await readOutputs(service, ['step-1']);

      expect(service.getOutputSizeStats()).toEqual({ totalBytes: 12, stepCount: 1 });
    });
  });

  describe('finishMetrics', () => {
    it('counts writes, cache hits, and ES fetches', async () => {
      const { service, ioClient } = buildHarness();
      writeOutput(service, 'cached', { v: 1 }, 8);
      writeOutput(service, 'miss', { v: 2 }, 8);
      await service.flush();
      // Evict nothing; re-read cached from the LRU, then force an ES miss path.
      expect(
        (await readOutputs(service, ['cached'])).get(executionIoId('output', 'cached'))
      ).toEqual({ v: 1 });
      expect(ioClient.getByIds).not.toHaveBeenCalled();

      ioClient.getByIds.mockResolvedValue(ioGetResponse([storedIo('output', 'other', { v: 3 })]));
      expect((await readOutputs(service, ['other'])).get(executionIoId('output', 'other'))).toEqual(
        { v: 3 }
      );

      const report = service.finishMetrics();
      expect(report.writes).toBe(2);
      expect(report.reads).toBe(2);
      expect(report.liveHits).toBe(0);
      expect(report.cacheHits).toBe(1);
      expect(report.hitRate).toBe(0.5);
      expect(report.esFetches).toBe(1);
      expect(report.esFetchCalls).toBe(1);
      expect(report.esFetchTotalMs).toBeGreaterThanOrEqual(0);
      expect(report.rehydrationTotalMs).toBeGreaterThanOrEqual(report.esFetchTotalMs);
      expect(report.esFetchMaxMs).toBeGreaterThanOrEqual(0);
      expect(report.cacheEvictions).toBe(0);
      expect(report.admitRejected).toBe(0);
      expect(report.largestPayloadBytes).toBe(8);
      expect(report.livePeakBytes).toBe(16);
      expect(report.cachePeakBytes).toBeGreaterThanOrEqual(16);
      expect(report.residentPeakBytes).toBeGreaterThanOrEqual(16);
      expect(report.limits.maxCacheBytes).toBe(Infinity);
    });

    it('counts LRU pressure evictions', () => {
      // Two 9-byte entries cannot both stay in a 10-byte budget.
      const { service } = buildHarness({ maxBytes: 10 });
      writeOutput(service, 'a', { v: 'a' }, 9);
      writeOutput(service, 'b', { v: 'b' }, 9);

      expect(service.finishMetrics().cacheEvictions).toBe(1);
    });

    it('peaks unique resident memory while payloads are still live', () => {
      const { service } = buildHarness();
      writeOutput(service, 'a', { v: 1 }, 100);
      writeOutput(service, 'b', { v: 2 }, 50);

      const report = service.finishMetrics();
      expect(report.cachePeakBytes).toBe(150);
      expect(report.livePeakBytes).toBe(150);
      // Same payloads in live and cache — resident counts each id once.
      expect(report.residentPeakBytes).toBe(150);
      expect(report.residentPeakEntries).toBe(2);
      expect(report.largestPayloadBytes).toBe(100);
    });

    it('counts sized payloads refused by the admit cap', () => {
      const { service } = buildHarness({ maxBytes: 1000, maxEntryBytes: 50 });
      writeOutput(service, 'big', { v: 1 }, 200);

      expect(service.finishMetrics().admitRejected).toBe(1);
    });
  });

  describe('accessibility-keyed cache', () => {
    it('overwrites the same contextId when a newer execution writes', async () => {
      const { service, stepExecutionRepository } = buildHarness();
      writeOutput(service, 'exec-old', { v: 'old' }, undefined, 'process');
      writeOutput(service, 'exec-new', { v: 'new' }, undefined, 'process');

      expect(
        (await service.readBatch([ref('exec-new', 'process', 'output')])).get(
          executionIoId('output', 'exec-new')
        )
      ).toEqual({ v: 'new' });
      expect(stepExecutionRepository.getStepExecutionsByIds).not.toHaveBeenCalled();
    });

    it('keeps flushed data.set outputs when a later iteration reuses the contextId', async () => {
      const { service, ioClient } = buildHarness({ maxBytes: 0 });
      service.write({
        executionId: 'iter-0',
        contextId: 'process',
        type: 'output',
        value: { n: 0 },
        keep: true,
      });
      service.write({
        executionId: 'iter-1',
        contextId: 'process',
        type: 'output',
        value: { n: 1 },
        keep: true,
      });
      await service.flush();

      const batch = await service.readBatch([
        ref('iter-0', 'process', 'output'),
        ref('iter-1', 'process', 'output'),
      ]);

      expect(batch.get(executionIoId('output', 'iter-0'))).toEqual({ n: 0 });
      expect(batch.get(executionIoId('output', 'iter-1'))).toEqual({ n: 1 });
      expect(ioClient.getByIds).not.toHaveBeenCalled();
    });

    it('misses when contextId matches but executionId does not (rehydrates by id)', async () => {
      const { service, ioClient } = buildHarness();
      writeOutput(service, 'exec-new', { v: 'new' }, undefined, 'process');
      ioClient.getByIds.mockResolvedValue(
        ioGetResponse([storedIo('output', 'exec-old', { v: 'old' })])
      );

      expect(
        (await service.readBatch([ref('exec-old', 'process', 'output')])).get(
          executionIoId('output', 'exec-old')
        )
      ).toEqual({ v: 'old' });
      expect(ioClient.getByIds).toHaveBeenCalledWith(['output:exec-old']);
    });

    it('keeps parallel branches with different contextIds isolated', async () => {
      const { service, stepExecutionRepository } = buildHarness();
      writeOutput(service, 'exec-b0', { branch: 0 }, undefined, 'process|fanOut=p1|branch=0');
      writeOutput(service, 'exec-b1', { branch: 1 }, undefined, 'process|fanOut=p1|branch=1');

      const batch = await service.readBatch([
        ref('exec-b0', 'process|fanOut=p1|branch=0', 'output'),
        ref('exec-b1', 'process|fanOut=p1|branch=1', 'output'),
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
        (await service.readBatch([ref('a', 'ctx-a', 'output')])).get(executionIoId('output', 'a'))
      ).toEqual({ from: 'live' });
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
        bulkCreate: jest.fn(async (request: { documents: Array<{ id: string }> }) => {
          created.push(request.documents.map((document) => document.id));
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
        bulkCreate: jest.fn(
          () =>
            new Promise<{ items: []; errors: false }>((resolve) => {
              resolveCreate = resolve;
            })
        ),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    // While bulkCreate is in flight, liveIo (inFlightIo) still wins over the LRU.
    service.write({
      executionId: 'first',
      contextId: 'first',
      type: 'input',
      value: { id: 'first' },
    });
    const flushPromise = service.flush();
    await Promise.resolve();

    expect(
      (await service.readBatch([ref('first', 'first', 'input')])).get(
        executionIoId('input', 'first')
      )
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
        bulkCreate: jest.fn(async () => {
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
        bulkCreate: jest.fn(async () => ({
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
        bulkCreate: jest.fn(async (request: { documents: Array<{ id: string }> }) => {
          created.push(request.documents.map((document) => document.id));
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
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: null,
      sizeBytes: fiftyMb,
    });
    service.write({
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
        bulkCreate: jest.fn(async (request: { documents: Array<{ value: unknown }> }) => {
          created.push(request.documents.map((document) => document.value));
          if (created.length === 1) {
            service.write({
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
        bulkCreate: jest.fn(async (request: { documents: Array<{ id: string }> }) => {
          created.push(request.documents.map((document) => document.id));
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });
    const thirtyMb = 30 * 1024 * 1024;

    service.write({
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: null,
      sizeBytes: thirtyMb,
    });
    service.write({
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
        bulkCreate: jest.fn(async (request: { documents: Array<{ id: string }> }) => {
          created.push(request.documents.map((document) => document.id));
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });
    const fiftyMb = 50 * 1024 * 1024;

    service.write({
      executionId: 'a',
      contextId: 'a',
      type: 'output',
      value: null,
      sizeBytes: fiftyMb,
    });
    service.write({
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
        bulkCreate: jest.fn(async (request: { documents: Array<{ id: string }> }) => {
          created.push(request.documents.map((document) => document.id));
          return { items: [], errors: false };
        }),
      } as unknown as ExecutionsIoClient,
      logger: loggerMock.create(),
    });

    service.write({
      executionId: 'big',
      contextId: 'big',
      type: 'output',
      value: null,
      sizeBytes: 90 * 1024 * 1024,
    });
    await service.flush();

    expect(created).toEqual([[executionIoId('output', 'big')]]);
  });

  it('logs a storage shutdown at warn and rethrows it', async () => {
    const logger = loggerMock.create();
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulkCreate: jest.fn(async () => {
          throw new WorkflowExecutionStorageStoppedError();
        }),
      } as unknown as ExecutionsIoClient,
      logger,
    });

    write(service, 'run-1');

    await expect(service.flush()).rejects.toBeInstanceOf(WorkflowExecutionStorageStoppedError);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to flush pending IO: execution storage stopped during shutdown',
      expect.objectContaining({
        batchSize: 1,
        executionIds: ['run-1'],
      })
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs other flush failures at error and rethrows them', async () => {
    const logger = loggerMock.create();
    const service = new StepIoService({
      ioClient: {
        getByIds: jest.fn(),
        bulkCreate: jest.fn(async () => {
          throw new Error('bulk failed');
        }),
      } as unknown as ExecutionsIoClient,
      logger,
    });

    write(service, 'run-1');

    await expect(service.flush()).rejects.toThrow('bulk failed');
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to flush pending IO',
      expect.objectContaining({ error: expect.any(Error) })
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
