/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { HistorySnapshotClient } from './history_snapshot_client';
import type { HistorySnapshotRun } from './history_snapshot_client';
import { HISTORY_SNAPSHOT_STAMP_SCRIPT } from './constants';
import {
  cancelTask,
  createIndex,
  deleteIndex,
  pollTaskUntil,
  startReindex,
  toReindexResult,
} from '../../infra/elasticsearch';
import { deleteExpiredHistorySnapshots } from './expire_history_snapshots';
import {
  DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
  MAX_ERROR_MESSAGE_LENGTH,
} from '../saved_objects';
import { resolveLatestEntitiesIndexName } from '../asset_manager/resolve_entity_store_indices';

jest.mock('../../infra/elasticsearch');
jest.mock('./expire_history_snapshots');
jest.mock('../asset_manager/resolve_entity_store_indices');

const mockCreateIndex = createIndex as jest.MockedFunction<typeof createIndex>;
const mockStartReindex = startReindex as jest.MockedFunction<typeof startReindex>;
const mockPollTaskUntil = pollTaskUntil as jest.MockedFunction<typeof pollTaskUntil>;
const mockCancelTask = cancelTask as jest.MockedFunction<typeof cancelTask>;
const mockDeleteIndex = deleteIndex as jest.MockedFunction<typeof deleteIndex>;

const completed = (response: Record<string, unknown>) => ({
  status: 'completed' as const,
  response,
});
const mockDeleteExpiredHistorySnapshots = deleteExpiredHistorySnapshots as jest.MockedFunction<
  typeof deleteExpiredHistorySnapshots
>;
const mockResolveLatestEntitiesIndexName = resolveLatestEntitiesIndexName as jest.MockedFunction<
  typeof resolveLatestEntitiesIndexName
>;

const mockGlobalStateStarted = {
  historySnapshot: { status: 'started' as const, frequency: '24h' },
  logsExtraction: {},
};

function createMockGlobalStateClient(overrides?: { status?: 'started' | 'stopped' }) {
  const historySnapshot = {
    ...mockGlobalStateStarted.historySnapshot,
    ...(overrides?.status && { status: overrides.status }),
  };
  return {
    findOrThrow: jest.fn().mockResolvedValue({
      ...mockGlobalStateStarted,
      historySnapshot,
    }),
    update: jest.fn().mockResolvedValue(undefined),
  };
}

function createMockTaskManager() {
  // Default: return the task in tasks[] so callers see it as "changed".
  // Tests that need the already-in-desired-state path override with tasks: [].
  return {
    bulkEnable: jest.fn().mockResolvedValue({
      tasks: [{ id: 'entity_store:v2:history_snapshot_task:default' }],
      errors: [],
    }),
    bulkDisable: jest.fn().mockResolvedValue({
      tasks: [{ id: 'entity_store:v2:history_snapshot_task:default' }],
      errors: [],
    }),
    runSoon: jest.fn().mockResolvedValue({ id: 'entity_store:v2:history_snapshot_task:default' }),
    bulkUpdateState: jest.fn().mockResolvedValue({ tasks: [], errors: [] }),
    get: jest.fn().mockResolvedValue({ state: {} }),
    ensureScheduled: jest
      .fn()
      .mockResolvedValue({ id: 'entity_store:v2:history_snapshot_task:default' }),
  };
}

const flushPromises = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('HistorySnapshotClient', () => {
  const namespace = 'default';
  const taskId = 'entity_store:v2:history_snapshot_task:default';
  const request = { headers: {} } as KibanaRequest;
  let mockLogger: ReturnType<typeof loggerMock.create>;
  let mockEsClient: jest.Mocked<ElasticsearchClient>;
  let mockInternalEsClient: jest.Mocked<ElasticsearchClient>;
  let mockGlobalStateClient: ReturnType<typeof createMockGlobalStateClient>;
  let mockTaskManager: ReturnType<typeof createMockTaskManager>;
  let client: HistorySnapshotClient;

  const createClient = () => {
    mockLogger = loggerMock.create();
    return new HistorySnapshotClient({
      logger: mockLogger,
      esClient: mockEsClient,
      internalEsClient: mockInternalEsClient,
      namespace,
      globalStateClient:
        mockGlobalStateClient as unknown as import('../saved_objects').EntityStoreGlobalStateClient,
      taskManager: mockTaskManager as unknown as TaskManagerStartContract,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDeleteExpiredHistorySnapshots.mockResolvedValue({ deleted: [] });
    jest
      .mocked(toReindexResult)
      .mockImplementation(jest.requireActual('../../infra/elasticsearch/reindex').toReindexResult);
    mockLogger = loggerMock.create();
    mockEsClient = {
      count: jest.fn().mockResolvedValue({ count: 5 }),
    } as unknown as jest.Mocked<ElasticsearchClient>;
    mockInternalEsClient = {} as jest.Mocked<ElasticsearchClient>;
    mockGlobalStateClient = createMockGlobalStateClient();
    mockTaskManager = createMockTaskManager();
    mockResolveLatestEntitiesIndexName.mockResolvedValue('.entities.v2.latest.default-00002');
    client = createClient();
  });

  describe('updateConfig', () => {
    it('persists interval and retention and reschedules the task', async () => {
      await client.updateConfig(request, { frequency: '12h', retentionDays: 90 });

      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { frequency: '12h', retentionDays: 90 },
      });
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: taskId,
          taskType: 'entity_store:v2:history_snapshot_task',
          schedule: { interval: '12h' },
          state: { namespace },
          params: {},
        }),
        { request }
      );
    });

    describe('with a cycle paused between runs', () => {
      it('runs the task now so the new interval does not postpone the cycle', async () => {
        mockTaskManager.get.mockResolvedValue({ state: { namespace, run: { phase: 'reindex' } } });

        await client.updateConfig(request, { frequency: '48h' });

        expect(mockTaskManager.ensureScheduled).toHaveBeenCalled();
        expect(mockTaskManager.runSoon).toHaveBeenCalledWith(taskId);
      });

      it('does not run the task when no cycle is paused', async () => {
        await client.updateConfig(request, { frequency: '48h' });

        expect(mockTaskManager.runSoon).not.toHaveBeenCalled();
      });

      it('warns and still succeeds when the task cannot be read or run', async () => {
        mockTaskManager.get.mockRejectedValue(new Error('not found'));

        await expect(client.updateConfig(request, { frequency: '48h' })).resolves.toBeUndefined();

        expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('not found'));
      });
    });

    it('persists retention without rescheduling when the interval is omitted', async () => {
      await client.updateConfig(request, { retentionDays: 15 });

      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { retentionDays: 15 },
      });
      expect(mockTaskManager.ensureScheduled).not.toHaveBeenCalled();
    });

    it('persists interval and reschedules when retention is omitted', async () => {
      await client.updateConfig(request, { frequency: '6h' });

      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { frequency: '6h' },
      });
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: taskId,
          schedule: { interval: '6h' },
        }),
        { request }
      );
    });

    it('does nothing when no params are passed', async () => {
      await client.updateConfig(request, {});

      expect(mockGlobalStateClient.update).not.toHaveBeenCalled();
      expect(mockTaskManager.ensureScheduled).not.toHaveBeenCalled();
    });

    it('does not reschedule when persisting the config fails', async () => {
      mockGlobalStateClient.update.mockRejectedValueOnce(new Error('not found'));

      await expect(
        client.updateConfig(request, { frequency: '2h', retentionDays: 10 })
      ).rejects.toThrow('not found');
      expect(mockTaskManager.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('runHistorySnapshot', () => {
    const latestIndex = '.entities.v2.latest.default-00001';

    const savedRun = (overrides: Partial<HistorySnapshotRun> = {}): HistorySnapshotRun => ({
      phase: 'reindex',
      esTaskId: 'node:1',
      latestIndex,
      historySnapshotIndex: '.entities.v2.history.default.2026-11-03-08',
      timestampNow: '2026-11-03T08:00:00.000Z',
      cycleStartedAt: '2026-11-03T08:00:00.000Z',
      phaseStartedAt: '2026-11-03T08:00:00.000Z',
      ...overrides,
    });

    beforeEach(() => {
      mockCreateIndex.mockResolvedValue(undefined);
      mockStartReindex.mockResolvedValue('node:reindex');
    });

    it('copies latest into a history index stamped with the snapshot time', async () => {
      mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 5, created: 5 }));

      const result = await client.runHistorySnapshot();

      expect(result).toEqual({
        ok: true,
        historySnapshotIndex: expect.stringMatching(
          /\.entities\.v2\.history\.default\.\d{4}-\d{2}-\d{2}-\d{2}$/
        ),
        docCount: 5,
      });
      expect(mockCreateIndex).toHaveBeenCalledTimes(1);
      expect(mockStartReindex).toHaveBeenCalledWith(
        mockEsClient,
        expect.objectContaining({
          source: { index: latestIndex },
          dest: { index: expect.stringMatching(/\.entities\.v2\.history\.default\./) },
          script: {
            source: HISTORY_SNAPSHOT_STAMP_SCRIPT,
            params: { snapshotTimestamp: expect.any(String) },
          },
        })
      );
      expect(mockPollTaskUntil).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: 'node:reindex', deadline: undefined })
      );
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { lastExecutionTimestamp: expect.any(String), lastError: null },
      });
      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          namespace,
          retentionDays: 60,
        })
      );
    });

    it('stamps only @timestamp and does not touch the latest index', () => {
      expect(HISTORY_SNAPSHOT_STAMP_SCRIPT).toBe(
        "ctx._source['@timestamp'] = params.snapshotTimestamp;"
      );
    });

    it('counts the latest index before creating the history index', async () => {
      mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 5, created: 5 }));

      await client.runHistorySnapshot();

      expect(mockEsClient.count).toHaveBeenCalledWith({ index: latestIndex });
      expect(mockCreateIndex).toHaveBeenCalledTimes(1);
    });

    it('returns success with docCount 0 without creating a history index when latest index has no docs', async () => {
      jest.mocked(mockEsClient.count).mockResolvedValueOnce({ count: 0 } as never);

      const result = await client.runHistorySnapshot();

      expect(result).toEqual({
        ok: true,
        historySnapshotIndex: expect.stringMatching(/\.entities\.v2\.history\.default\./),
        docCount: 0,
      });
      expect(mockCreateIndex).not.toHaveBeenCalled();
      expect(mockStartReindex).not.toHaveBeenCalled();
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { lastExecutionTimestamp: expect.any(String), lastError: null },
      });
      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledTimes(1);
    });

    it('returns in progress with the reindex task when the deadline passes', async () => {
      mockPollTaskUntil.mockResolvedValueOnce({ status: 'pending' });
      const deadline = Date.now() + 1000;

      const result = await client.runHistorySnapshot({ deadline });

      expect(result).toEqual({
        ok: true,
        inProgress: true,
        run: expect.objectContaining({
          phase: 'reindex',
          esTaskId: 'node:reindex',
          latestIndex,
          historySnapshotIndex: expect.stringMatching(/\.entities\.v2\.history\.default\./),
        }),
      });
      expect(mockPollTaskUntil).toHaveBeenCalledWith(expect.objectContaining({ deadline }));
      expect(mockGlobalStateClient.update).not.toHaveBeenCalled();
      expect(mockDeleteExpiredHistorySnapshots).not.toHaveBeenCalled();
    });

    it('resumes a saved reindex without starting a new one', async () => {
      mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 4 }));
      const run = savedRun();

      const result = await client.runHistorySnapshot({ run });

      expect(mockCreateIndex).not.toHaveBeenCalled();
      expect(mockStartReindex).not.toHaveBeenCalled();
      expect(mockPollTaskUntil).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'node:1' }));
      expect(result).toEqual({
        ok: true,
        historySnapshotIndex: run.historySnapshotIndex,
        docCount: 4,
      });
    });

    it('cancels a reset saved by an older version and completes the cycle', async () => {
      const result = await client.runHistorySnapshot({
        run: savedRun({ phase: 'reset', esTaskId: 'node:2', docCount: 9 }),
      });

      expect(mockCancelTask).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'node:2' }));
      expect(mockPollTaskUntil).not.toHaveBeenCalled();
      // The copy finished before the reset phase, so the history index stays.
      expect(mockDeleteIndex).not.toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({ ok: true, docCount: 9 }));
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { lastExecutionTimestamp: expect.any(String), lastError: null },
      });
    });

    it('starts the copy again from an empty index and a new snapshot time when its Elasticsearch task no longer exists', async () => {
      mockPollTaskUntil
        .mockResolvedValueOnce({ status: 'missing' })
        .mockResolvedValueOnce(completed({ total: 0 }));
      const run = savedRun();

      const result = await client.runHistorySnapshot({ run });

      // The partial copy can hold documents deleted since, so it goes before the new copy starts.
      expect(mockDeleteIndex).toHaveBeenCalledWith(mockEsClient, run.historySnapshotIndex);
      expect(mockCreateIndex).toHaveBeenCalledWith(mockEsClient, run.historySnapshotIndex, {
        throwIfExists: false,
      });
      expect(mockDeleteIndex.mock.invocationCallOrder[0]).toBeLessThan(
        mockStartReindex.mock.invocationCallOrder[0]
      );
      const [, reindexRequest] = mockStartReindex.mock.calls[0];
      expect(reindexRequest).toEqual(
        expect.objectContaining({
          source: { index: run.latestIndex },
          dest: { index: run.historySnapshotIndex },
        })
      );
      const { snapshotTimestamp } = reindexRequest.script!.params as { snapshotTimestamp: string };
      expect(snapshotTimestamp).not.toBe(run.timestampNow);
      expect(Date.parse(snapshotTimestamp)).toBeGreaterThan(Date.parse(run.timestampNow));
      expect(mockPollTaskUntil).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ taskId: 'node:reindex' })
      );
      expect(result).toEqual(expect.objectContaining({ ok: true, docCount: 0 }));
    });

    it('fails and deletes the partial copy when the Elasticsearch task was cancelled', async () => {
      mockPollTaskUntil.mockResolvedValueOnce(
        completed({ total: 10, created: 3, canceled: 'by user request' })
      );
      const run = savedRun();

      const result = await client.runHistorySnapshot({ run });

      expect(result.ok).toBe(false);
      expect(mockDeleteIndex).toHaveBeenCalledWith(mockInternalEsClient, run.historySnapshotIndex);
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: expect.objectContaining({
          lastError: {
            message: expect.stringContaining('was cancelled: by user request'),
            timestamp: expect.any(String),
          },
        }),
      });
    });

    it('cancels the Elasticsearch task and deletes the partial copy when the run is aborted', async () => {
      const abortController = new AbortController();
      mockPollTaskUntil.mockImplementationOnce(async () => {
        abortController.abort();
        throw new Error('Task polling aborted');
      });

      const result = await client.runHistorySnapshot({ abortSignal: abortController.signal });

      expect(result.ok).toBe(false);
      expect(mockCancelTask).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockInternalEsClient,
          taskId: 'node:reindex',
          waitForCompletion: true,
        })
      );
      const [, deletedIndex] = mockDeleteIndex.mock.calls[0];
      expect(deletedIndex).toMatch(/\.entities\.v2\.history\.default\./);
      // A reindex batch still in flight would create the index again after the delete.
      expect(mockCancelTask.mock.invocationCallOrder[0]).toBeLessThan(
        mockDeleteIndex.mock.invocationCallOrder[0]
      );
    });

    it('keeps the original error when deleting the partial copy fails', async () => {
      mockPollTaskUntil.mockRejectedValueOnce(new Error('reindex failed'));
      mockDeleteIndex.mockRejectedValueOnce(new Error('delete failed'));

      const result = await client.runHistorySnapshot();

      expect(result.ok).toBe(false);
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('delete failed'));
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: expect.objectContaining({
          lastError: { message: 'reindex failed', timestamp: expect.any(String) },
        }),
      });
    });

    it('cuts a long error message to the limit before saving it', async () => {
      mockPollTaskUntil.mockRejectedValueOnce(new Error('x'.repeat(3000)));

      await client.runHistorySnapshot();

      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: expect.objectContaining({
          lastError: {
            message: 'x'.repeat(MAX_ERROR_MESSAGE_LENGTH),
            timestamp: expect.any(String),
          },
        }),
      });
    });

    it('returns skipped when history snapshot status is not started', async () => {
      mockGlobalStateClient.findOrThrow.mockResolvedValue({
        ...mockGlobalStateStarted,
        historySnapshot: { ...mockGlobalStateStarted.historySnapshot, status: 'stopped' },
      });
      client = createClient();

      const result = await client.runHistorySnapshot();

      expect(result.ok).toBe(true);
      expect(result).toHaveProperty('skipped', true);
      expect(mockCreateIndex).not.toHaveBeenCalled();
      expect(mockStartReindex).not.toHaveBeenCalled();
      expect(mockCancelTask).not.toHaveBeenCalled();
      expect(mockGlobalStateClient.update).not.toHaveBeenCalled();
      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledTimes(0);
    });

    it('cancels a saved run and deletes its partial copy when history snapshot status is not started', async () => {
      mockGlobalStateClient.findOrThrow.mockResolvedValue({
        ...mockGlobalStateStarted,
        historySnapshot: { ...mockGlobalStateStarted.historySnapshot, status: 'stopped' },
      });
      const run = savedRun();

      const result = await client.runHistorySnapshot({ run });

      expect(result).toHaveProperty('skipped', true);
      expect(mockCancelTask).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'node:1' }));
      expect(mockDeleteIndex).toHaveBeenCalledWith(mockInternalEsClient, run.historySnapshotIndex);
      expect(mockPollTaskUntil).not.toHaveBeenCalled();
    });

    describe('when the snapshot is disabled during the run', () => {
      const stoppedState = {
        ...mockGlobalStateStarted,
        historySnapshot: { ...mockGlobalStateStarted.historySnapshot, status: 'stopped' as const },
      };

      // The first read is the check at the start of the run, which still sees `started`.
      const stopAfterStart = () => {
        mockGlobalStateClient.findOrThrow
          .mockResolvedValueOnce(mockGlobalStateStarted)
          .mockResolvedValue(stoppedState);
      };

      it('cancels the task, deletes the partial copy and returns no run instead of an unfinished one', async () => {
        stopAfterStart();
        mockPollTaskUntil.mockResolvedValueOnce({ status: 'pending' });

        const result = await client.runHistorySnapshot({ deadline: Date.now() + 1000 });

        expect(result).toEqual({ ok: true, skipped: true });
        expect(mockCancelTask).toHaveBeenCalledWith(
          expect.objectContaining({ taskId: 'node:reindex', waitForCompletion: true })
        );
        const [, deletedIndex] = mockDeleteIndex.mock.calls[0];
        expect(deletedIndex).toMatch(/\.entities\.v2\.history\.default\./);
      });

      it('keeps the run when the disabled check fails at the deadline', async () => {
        mockGlobalStateClient.findOrThrow
          .mockResolvedValueOnce(mockGlobalStateStarted)
          .mockRejectedValue(new Error('read failed'));
        mockPollTaskUntil.mockResolvedValueOnce({ status: 'pending' });

        const result = await client.runHistorySnapshot({ deadline: Date.now() + 1000 });

        expect(result).toEqual({
          ok: true,
          inProgress: true,
          run: expect.objectContaining({ esTaskId: 'node:reindex' }),
        });
        expect(mockCancelTask).not.toHaveBeenCalled();
        expect(mockDeleteIndex).not.toHaveBeenCalled();
      });

      it('fails the cycle instead of keeping the run when deleting the partial copy fails', async () => {
        stopAfterStart();
        mockPollTaskUntil.mockResolvedValueOnce({ status: 'pending' });
        mockDeleteIndex.mockRejectedValueOnce(new Error('delete failed'));

        const result = await client.runHistorySnapshot({ deadline: Date.now() + 1000 });

        expect(result).toEqual({
          ok: false,
          error: expect.any(Error),
          cause: new Error('delete failed'),
        });
      });

      it('does not start a missing task again and deletes its partial copy', async () => {
        stopAfterStart();
        mockPollTaskUntil.mockResolvedValueOnce({ status: 'missing' });
        const run = savedRun();

        const result = await client.runHistorySnapshot({ run });

        expect(result).toEqual({ ok: true, skipped: true });
        expect(mockStartReindex).not.toHaveBeenCalled();
        expect(mockCreateIndex).not.toHaveBeenCalled();
        expect(mockDeleteIndex).toHaveBeenCalledTimes(1);
        expect(mockDeleteIndex).toHaveBeenCalledWith(
          mockInternalEsClient,
          run.historySnapshotIndex
        );
      });

      it('keeps going while the snapshot stays started', async () => {
        mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 5, created: 5 }));

        const result = await client.runHistorySnapshot();

        expect(result).toEqual(expect.objectContaining({ ok: true, docCount: 5 }));
        expect(mockCancelTask).not.toHaveBeenCalled();
      });
    });

    it('returns error when createIndex throws', async () => {
      mockCreateIndex.mockRejectedValue(new Error('index creation failed'));

      const result = await client.runHistorySnapshot();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toBe('History snapshot failed');
      }
      expect(mockStartReindex).not.toHaveBeenCalled();
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: expect.objectContaining({
          lastError: { message: 'index creation failed', timestamp: expect.any(String) },
        }),
      });
      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledTimes(1);
    });

    describe('system events', () => {
      const writeRun = jest.fn();
      const createClientWithWriter = () =>
        new HistorySnapshotClient({
          logger: mockLogger,
          esClient: mockEsClient,
          internalEsClient: mockInternalEsClient,
          namespace,
          globalStateClient:
            mockGlobalStateClient as unknown as import('../saved_objects').EntityStoreGlobalStateClient,
          taskManager: mockTaskManager as unknown as TaskManagerStartContract,
          systemEventsWriter: {
            writeRun,
          } as unknown as import('../system_events').SystemEventsWriter,
        });

      beforeEach(() => writeRun.mockReset());

      it('records a successful run with the doc count and trigger', async () => {
        mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 5, created: 5 }));

        await createClientWithWriter().runHistorySnapshot({ trigger: 'task', executionUuid: 'e1' });

        expect(writeRun).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'history_snapshot',
            outcome: 'success',
            trigger: 'task',
            executionUuid: 'e1',
            historySnapshot: { doc_count: 5 },
          })
        );
      });

      it('records a failed run with the underlying error', async () => {
        mockCreateIndex.mockRejectedValue(new Error('index creation failed'));

        await createClientWithWriter().runHistorySnapshot();

        expect(writeRun).toHaveBeenCalledWith(
          expect.objectContaining({
            outcome: 'failure',
            trigger: 'user',
            error: new Error('index creation failed'),
          })
        );
      });

      it('records nothing for a skipped run', async () => {
        mockGlobalStateClient.findOrThrow.mockResolvedValue({
          ...mockGlobalStateStarted,
          historySnapshot: { ...mockGlobalStateStarted.historySnapshot, status: 'stopped' },
        });

        await createClientWithWriter().runHistorySnapshot();

        expect(writeRun).not.toHaveBeenCalled();
      });
    });

    it('returns error and deletes the partial copy when the reindex task fails', async () => {
      mockPollTaskUntil.mockRejectedValueOnce(new Error('reindex failed'));

      const result = await client.runHistorySnapshot();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toBe('History snapshot failed');
      }
      const [, deletedIndex] = mockDeleteIndex.mock.calls[0];
      expect(deletedIndex).toMatch(/\.entities\.v2\.history\.default\./);
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: expect.objectContaining({
          lastError: { message: 'reindex failed', timestamp: expect.any(String) },
        }),
      });
      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledTimes(1);
    });

    it('returns error and still runs retention cleanup when source-index resolution fails', async () => {
      mockResolveLatestEntitiesIndexName.mockRejectedValue(new Error('lookup failed'));

      const result = await client.runHistorySnapshot();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toBe('History snapshot failed');
      }
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: expect.objectContaining({
          lastError: { message: 'lookup failed', timestamp: expect.any(String) },
        }),
      });
      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledTimes(1);
    });

    it('still succeeds when retention cleanup throws', async () => {
      mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 0 }));
      mockDeleteExpiredHistorySnapshots.mockRejectedValue(new Error('cleanup failed'));

      const result = await client.runHistorySnapshot();

      expect(result).toEqual(expect.objectContaining({ ok: true, docCount: 0 }));
      expect(mockLogger.error).toHaveBeenCalledWith(
        'history snapshot: retention cleanup failed: cleanup failed'
      );
    });

    it('calls deleteExpiredHistorySnapshots with configured retentionDays when set in global state', async () => {
      mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 5 }));
      mockGlobalStateClient.findOrThrow.mockResolvedValue({
        ...mockGlobalStateStarted,
        historySnapshot: { ...mockGlobalStateStarted.historySnapshot, retentionDays: 7 },
      });

      await client.runHistorySnapshot();

      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledWith(
        expect.objectContaining({
          retentionDays: 7,
        })
      );
    });

    it('calls deleteExpiredHistorySnapshots with default retention when retentionDays is not configured', async () => {
      mockPollTaskUntil.mockResolvedValueOnce(completed({ total: 0 }));

      await client.runHistorySnapshot();

      expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledWith(
        expect.objectContaining({
          retentionDays: DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
        })
      );
    });
  });

  describe('enable', () => {
    it('enables without runSoon, persists started status, then schedules immediate run', async () => {
      await client.enable(request);

      expect(mockGlobalStateClient.findOrThrow).toHaveBeenCalledTimes(1);
      // Step 1: enable only, no runSoon — status is persisted before any worker can claim
      expect(mockTaskManager.bulkEnable).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.bulkEnable).toHaveBeenCalledWith([taskId], false, { request });
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { status: 'started', frequency: '24h' },
      });
      // Step 3: runSoon
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(taskId);
    });

    it('throws and does not update status when the initial enable fails', async () => {
      mockTaskManager.bulkEnable.mockResolvedValue({
        tasks: [],
        errors: [
          {
            id: taskId,
            type: 'task',
            error: { statusCode: 404, message: 'Not Found', error: 'Not Found' },
          },
        ],
      });

      await expect(client.enable(request)).rejects.toThrow(
        'Failed to enable history snapshot task: Not Found'
      );
      expect(mockGlobalStateClient.update).not.toHaveBeenCalled();
    });

    it('logs a warning but does not throw when runSoon fails', async () => {
      mockTaskManager.runSoon.mockRejectedValueOnce(new Error('conflict'));

      await expect(client.enable(request)).resolves.toBeUndefined();
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { status: 'started', frequency: '24h' },
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('runSoon failed'));
    });

    it('rolls back by disabling the task if the global state update fails', async () => {
      mockGlobalStateClient.update.mockRejectedValue(new Error('SO unavailable'));

      await expect(client.enable(request)).rejects.toThrow(
        'Failed to persist history snapshot started status'
      );
      expect(mockTaskManager.bulkDisable).toHaveBeenCalledWith([taskId], false, { request });
      expect(mockTaskManager.runSoon).not.toHaveBeenCalled();
    });

    it('logs a warning if the rollback bulkDisable also fails after the state update failure', async () => {
      mockGlobalStateClient.update.mockRejectedValue(new Error('SO unavailable'));
      mockTaskManager.bulkDisable.mockRejectedValue(new Error('TM unavailable'));

      await expect(client.enable(request)).rejects.toThrow(
        'Failed to persist history snapshot started status'
      );
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('roll back task enable')
      );
    });

    it('returns without updating state or running the task when it is already enabled', async () => {
      // bulkEnable is a no-op for an already-enabled task — Task Manager returns tasks: []
      mockTaskManager.bulkEnable.mockResolvedValue({ tasks: [], errors: [] });

      await client.enable(request);

      expect(mockGlobalStateClient.update).not.toHaveBeenCalled();
      expect(mockTaskManager.runSoon).not.toHaveBeenCalled();
    });
  });

  describe('disable', () => {
    it('disables the Task Manager task and marks snapshot status stopped', async () => {
      await client.disable(request);

      expect(mockTaskManager.bulkDisable).toHaveBeenCalledWith([taskId], false, { request });
      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        historySnapshot: { status: 'stopped', frequency: '24h' },
      });
    });

    it('throws when the task document is missing', async () => {
      mockTaskManager.bulkDisable.mockResolvedValue({
        tasks: [],
        errors: [
          {
            id: taskId,
            type: 'task',
            error: { statusCode: 404, message: 'Not Found', error: 'Not Found' },
          },
        ],
      });

      await expect(client.disable(request)).rejects.toThrow(
        'Failed to disable history snapshot task: Not Found'
      );
      expect(mockGlobalStateClient.update).not.toHaveBeenCalled();
    });

    it('rolls back by re-enabling the task if the global state update fails', async () => {
      mockGlobalStateClient.update.mockRejectedValue(new Error('SO unavailable'));

      await expect(client.disable(request)).rejects.toThrow(
        'Failed to persist history snapshot stopped status'
      );
      expect(mockTaskManager.bulkEnable).toHaveBeenCalledWith([taskId], false, { request });
    });

    it('logs a warning if the rollback bulkEnable also fails after the state update failure', async () => {
      mockGlobalStateClient.update.mockRejectedValue(new Error('SO unavailable'));
      mockTaskManager.bulkEnable.mockRejectedValue(new Error('TM unavailable'));

      await expect(client.disable(request)).rejects.toThrow(
        'Failed to persist history snapshot stopped status'
      );
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('roll back task disable')
      );
    });

    it('clears the unfinished run from task state, cancels its Elasticsearch task and deletes the partial copy', async () => {
      const run = {
        phase: 'reindex',
        esTaskId: 'node:1',
        historySnapshotIndex: '.entities.v2.history.default.2026-11-03-08',
      };
      mockTaskManager.bulkUpdateState.mockImplementation(async (_ids, mapFn) => {
        expect(mapFn({ namespace, run }, taskId)).toEqual({ namespace });
        return { tasks: [], errors: [] };
      });

      await client.disable(request);

      expect(mockTaskManager.bulkUpdateState).toHaveBeenCalledWith([taskId], expect.any(Function), {
        request,
      });
      expect(mockCancelTask).toHaveBeenCalledWith(
        expect.objectContaining({ esClient: mockInternalEsClient, taskId: 'node:1' })
      );
      expect(mockDeleteIndex).toHaveBeenCalledWith(mockInternalEsClient, run.historySnapshotIndex);
    });

    it('does not cancel anything when no run is in progress', async () => {
      mockTaskManager.bulkUpdateState.mockImplementation(async (_ids, mapFn) => {
        mapFn({ namespace }, taskId);
        return { tasks: [], errors: [] };
      });

      await client.disable(request);

      expect(mockCancelTask).not.toHaveBeenCalled();
    });

    it('returns without updating state when the task is already disabled', async () => {
      // bulkDisable is a no-op for an already-disabled task — Task Manager returns tasks: []
      mockTaskManager.bulkDisable.mockResolvedValue({ tasks: [], errors: [] });

      await client.disable(request);

      expect(mockGlobalStateClient.update).not.toHaveBeenCalled();
    });

    describe('with clearHistorySnapshots', () => {
      it('does not clear indices when option is not set', async () => {
        await client.disable(request);
        await flushPromises();

        expect(mockDeleteExpiredHistorySnapshots).not.toHaveBeenCalled();
      });

      it('does not clear indices when clearHistorySnapshots is false', async () => {
        await client.disable(request, { clearHistorySnapshots: false });
        await flushPromises();

        expect(mockDeleteExpiredHistorySnapshots).not.toHaveBeenCalled();
      });

      it('asynchronously deletes all history snapshot indices without a retention filter', async () => {
        mockDeleteExpiredHistorySnapshots.mockResolvedValue({
          deleted: [
            '.entities.v2.history.default.2024-01-01-00',
            '.entities.v2.history.default.2024-01-02-00',
          ],
        });

        await client.disable(request, { clearHistorySnapshots: true });

        expect(mockDeleteExpiredHistorySnapshots).toHaveBeenCalledWith({
          esClient: mockInternalEsClient,
          namespace,
          logger: mockLogger,
        });
        expect(mockLogger.info).not.toHaveBeenCalled();

        await flushPromises();

        expect(mockLogger.info).toHaveBeenCalledWith(
          'Deleted 2 history snapshot indices after disabling'
        );
      });

      it('logs info when no history snapshot indices exist to clear', async () => {
        mockDeleteExpiredHistorySnapshots.mockResolvedValue({ deleted: [] });

        await client.disable(request, { clearHistorySnapshots: true });
        await flushPromises();

        expect(mockLogger.info).toHaveBeenCalledWith('No history snapshot indices to delete.');
      });

      it('does not throw and logs an error if clearing indices fails', async () => {
        mockDeleteExpiredHistorySnapshots.mockRejectedValue(new Error('ES unavailable'));

        await expect(
          client.disable(request, { clearHistorySnapshots: true })
        ).resolves.toBeUndefined();

        await flushPromises();

        expect(mockLogger.error).toHaveBeenCalledWith(
          expect.stringContaining('Failed to clear history snapshot indices')
        );
      });
    });
  });
});
