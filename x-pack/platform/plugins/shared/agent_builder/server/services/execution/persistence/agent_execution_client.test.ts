/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import type { ChatEvent } from '@kbn/agent-builder-common';
import {
  ChatEventType,
  EventActorType,
  AgentExecutionMode,
  ExecutionStatus,
} from '@kbn/agent-builder-common';

const mockStorageClient = {
  index: jest.fn(),
  reconcileMappings: jest.fn(),
};

const mockBatchStorageClient = { index: jest.fn() };

jest.mock('./agent_execution_storage', () => ({
  ...jest.requireActual('./agent_execution_storage'),
  createStorage: () => ({ getClient: () => mockStorageClient }),
}));

jest.mock('./agent_execution_event_batch_storage', () => ({
  ...jest.requireActual('./agent_execution_event_batch_storage'),
  createBatchStorage: () => ({ getClient: () => mockBatchStorageClient }),
}));

import type { AgentExecutionClient } from './agent_execution_client';
import { createAgentExecutionClient } from './agent_execution_client';
import { agentExecutionIndexName } from './agent_execution_storage';
import { agentExecutionEventBatchIndexName } from './agent_execution_event_batch_storage';
import { EVENT_BATCH_READ_PAGE_SIZE } from '../constants';

type MockEsClient = ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

/** The script of the n-th scripted update sent to Elasticsearch. */
const updateScript = (esClient: MockEsClient, call = 0) =>
  (
    esClient.update.mock.calls[call][0] as {
      script: { source: string; params: Record<string, unknown> };
    }
  ).script;

const chunkEvent = (text: string): ChatEvent =>
  ({
    type: ChatEventType.messageChunk,
    data: { message_id: 'm1', text_chunk: text },
  }) as ChatEvent;

const notFoundError = () => Object.assign(new Error('not found'), { meta: { statusCode: 404 } });

const strictMappingError = () =>
  Object.assign(new Error('unknown field'), {
    meta: { statusCode: 400, body: { error: { type: 'strict_dynamic_mapping_exception' } } },
  });

const alreadyExistsError = () =>
  Object.assign(new Error('conflict'), {
    statusCode: 409,
    meta: { statusCode: 409, body: { error: { type: 'version_conflict_engine_exception' } } },
  });

describe('AgentExecutionClient', () => {
  const client = createAgentExecutionClient({
    logger: loggerMock.create(),
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
  });

  const createParams = {
    executionId: 'exec-1',
    agentId: 'agent-1',
    spaceId: 'default',
    agentParams: { nextInput: { message: 'hello' } },
    executionMode: AgentExecutionMode.conversation,
  } as const;

  beforeEach(() => {
    jest.clearAllMocks();
    mockStorageClient.index.mockResolvedValue({});
    mockStorageClient.reconcileMappings.mockResolvedValue(undefined);
    mockBatchStorageClient.index.mockResolvedValue({});
  });

  describe('create', () => {
    it('indexes the document with an atomic create', async () => {
      await client.create(createParams);

      expect(mockStorageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'exec-1', op_type: 'create', refresh: false })
      );
    });

    it('creates the document without inline events', async () => {
      const execution = await client.create(createParams);

      const [{ document }] = mockStorageClient.index.mock.calls[0];
      expect(document).not.toHaveProperty('events');
      expect(document).not.toHaveProperty('event_count');
      expect(execution).not.toHaveProperty('events');
      expect(execution).not.toHaveProperty('eventCount');
    });

    it('stores the owner on the document and returns it', async () => {
      const owner = { id: 'profile-alice', username: 'alice' };

      const execution = await client.create({ ...createParams, owner });

      expect(mockStorageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ owner }) })
      );
      expect(execution.owner).toEqual(owner);
    });

    it('stores a service account owner with its principal type', async () => {
      const owner = {
        id: 'service_account:kibana/automation',
        username: 'kibana/automation',
        type: 'service_account' as const,
      };

      const execution = await client.create({ ...createParams, owner });

      expect(mockStorageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ owner }) })
      );
      expect(execution.owner).toEqual(owner);
    });

    it('omits the owner when the caller has none', async () => {
      const execution = await client.create(createParams);

      const [{ document }] = mockStorageClient.index.mock.calls[0];
      expect(document).not.toHaveProperty('owner');
      expect(execution.owner).toBeUndefined();
    });

    it('stores the root execution on the document and returns it', async () => {
      const execution = await client.create({ ...createParams, rootExecutionId: 'root-1' });

      expect(mockStorageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ root_execution_id: 'root-1' }),
        })
      );
      expect(execution.rootExecutionId).toBe('root-1');
    });

    it('propagates document conflicts to the caller', async () => {
      const conflict = Object.assign(new Error('version conflict'), {
        meta: { statusCode: 409 },
      });
      mockStorageClient.index.mockRejectedValueOnce(conflict);

      await expect(client.create(createParams)).rejects.toBe(conflict);
    });
  });

  describe('updateStatus', () => {
    let esClient: MockEsClient;
    let statusClient: AgentExecutionClient;

    beforeEach(() => {
      esClient = elasticsearchServiceMock.createElasticsearchClient();
      statusClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });
    });

    it('writes the status and the error through a script that keeps aborted sticky', async () => {
      await statusClient.updateStatus('exec-1', ExecutionStatus.failed, {
        error: { code: 'internalError', message: 'boom' } as never,
      });

      expect(esClient.update).toHaveBeenCalledTimes(1);
      const [request] = esClient.update.mock.calls[0];
      expect(request).toMatchObject({ id: 'exec-1' });
      const script = updateScript(esClient);
      expect(script.params).toEqual({
        status: ExecutionStatus.failed,
        error: { code: 'internalError', message: 'boom' },
        abort_reason: null,
        response: null,
        batch_count: null,
      });
      expect(script.source).toContain('if (params.abort_reason != null)');
      // aborted must survive any later status (failed, completed, and a late running)
      expect(script.source).toContain(
        "ctx._source.status == 'aborted' && params.status != 'aborted'"
      );
      expect(script.source).toContain('if (params.error != null)');
    });

    it('passes a null error when none is given', async () => {
      await statusClient.updateStatus('exec-1', ExecutionStatus.running);

      expect(updateScript(esClient).params).toEqual({
        status: ExecutionStatus.running,
        error: null,
        abort_reason: null,
        response: null,
        batch_count: null,
      });
    });

    it('records the abort reason when given', async () => {
      const abortReason = {
        source: 'api' as const,
        actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
      };
      await statusClient.updateStatus('exec-1', ExecutionStatus.aborted, { abortReason });

      expect(updateScript(esClient).params).toEqual({
        status: ExecutionStatus.aborted,
        error: null,
        abort_reason: abortReason,
        response: null,
        batch_count: null,
      });
    });

    it('records the response and the batch count when given', async () => {
      await statusClient.updateStatus('exec-1', ExecutionStatus.completed, {
        response: { message: 'done' },
        batchCount: 4,
      });

      expect(updateScript(esClient).params).toMatchObject({
        status: ExecutionStatus.completed,
        response: { message: 'done' },
        batch_count: 4,
      });
      expect(mockStorageClient.reconcileMappings).not.toHaveBeenCalled();
    });

    it('starts a batched execution without checking the index mappings', async () => {
      await statusClient.updateStatus('exec-1', ExecutionStatus.running, { batchCount: 0 });

      expect(esClient.update).toHaveBeenCalledTimes(1);
      expect(mockStorageClient.reconcileMappings).not.toHaveBeenCalled();
    });

    it('reconciles a strict mapping rejection and retries the same status write once', async () => {
      esClient.update.mockRejectedValueOnce(strictMappingError());
      await statusClient.updateStatus('exec-1', ExecutionStatus.running, { batchCount: 0 });

      expect(mockStorageClient.reconcileMappings).toHaveBeenCalledTimes(1);
      const [reconciliation] = mockStorageClient.reconcileMappings.mock.invocationCallOrder;
      expect(reconciliation).toBeGreaterThan(esClient.update.mock.invocationCallOrder[0]);
      expect(reconciliation).toBeLessThan(esClient.update.mock.invocationCallOrder[1]);
      expect(esClient.update.mock.calls[1]).toEqual(esClient.update.mock.calls[0]);
    });

    it('propagates other bad requests without reconciling or retrying', async () => {
      const error = Object.assign(new Error('bad script'), {
        meta: { statusCode: 400, body: { error: { type: 'script_exception' } } },
      });
      esClient.update.mockRejectedValueOnce(error);
      await expect(
        statusClient.updateStatus('exec-1', ExecutionStatus.running, { batchCount: 0 })
      ).rejects.toBe(error);
      expect(mockStorageClient.reconcileMappings).not.toHaveBeenCalled();
      expect(esClient.update).toHaveBeenCalledTimes(1);
    });

    it('writes the batch count whatever the status, and the response only when the status is accepted', async () => {
      await statusClient.updateStatus('exec-1', ExecutionStatus.completed, {
        response: { message: 'done' },
        batchCount: 4,
      });

      const { source } = updateScript(esClient);
      expect(source).toContain('ctx._source.batch_count < params.batch_count');
      expect(source).toContain('if (params.response != null && !keepAborted)');
    });

    it('does not reconcile the mappings for a write without the new fields', async () => {
      await statusClient.updateStatus('exec-1', ExecutionStatus.failed, {
        error: { code: 'internalError', message: 'boom' } as never,
      });

      expect(mockStorageClient.reconcileMappings).not.toHaveBeenCalled();
    });
  });

  describe('createEventBatch', () => {
    let esClient: MockEsClient;
    let batchClient: AgentExecutionClient;

    const events = [
      { type: ChatEventType.messageChunk, data: { message_id: 'm1', text_chunk: 'hi' } },
    ] as ChatEvent[];
    const timestamp = '2026-01-01T00:00:00.000Z';
    const batch = (sequence: number) => ({ sequence, timestamp, events });

    beforeEach(() => {
      esClient = elasticsearchServiceMock.createElasticsearchClient();
      batchClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });
    });

    it('creates the first batch of a client through the storage adapter', async () => {
      await batchClient.createEventBatch('exec-1', batch(0));

      expect(mockBatchStorageClient.index).toHaveBeenCalledWith({
        id: 'exec-1:0',
        op_type: 'create',
        refresh: false,
        document: { execution_id: 'exec-1', sequence: 0, '@timestamp': timestamp, events },
      });
      expect(esClient.create).not.toHaveBeenCalled();
    });

    it('creates the later batches directly, without any index management', async () => {
      await batchClient.createEventBatch('exec-1', batch(0));
      await batchClient.createEventBatch('exec-1', batch(1));

      expect(mockBatchStorageClient.index).toHaveBeenCalledTimes(1);
      expect(esClient.create).toHaveBeenCalledWith({
        index: agentExecutionEventBatchIndexName,
        id: 'exec-1:1',
        refresh: false,
        require_alias: true,
        document: { execution_id: 'exec-1', sequence: 1, '@timestamp': timestamp, events },
      });
      expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    });

    it('treats an already existing batch as created, on both write routes', async () => {
      mockBatchStorageClient.index.mockRejectedValueOnce(alreadyExistsError());
      await expect(batchClient.createEventBatch('exec-1', batch(0))).resolves.toBeUndefined();

      esClient.create.mockRejectedValueOnce(alreadyExistsError());
      await expect(batchClient.createEventBatch('exec-1', batch(1))).resolves.toBeUndefined();
      expect(esClient.create).toHaveBeenCalledTimes(1);
    });

    it('rethrows a 409 that is not a document conflict', async () => {
      const other = Object.assign(new Error('other'), {
        statusCode: 409,
        meta: { statusCode: 409, body: { error: { type: 'something_else' } } },
      });
      mockBatchStorageClient.index.mockRejectedValueOnce(other);

      await expect(batchClient.createEventBatch('exec-1', batch(0))).rejects.toBe(other);
    });

    it('keeps using the storage adapter until a batch was created', async () => {
      mockBatchStorageClient.index.mockRejectedValueOnce(new Error('boom'));
      await expect(batchClient.createEventBatch('exec-1', batch(0))).rejects.toThrow('boom');

      await batchClient.createEventBatch('exec-1', batch(0));

      expect(mockBatchStorageClient.index).toHaveBeenCalledTimes(2);
      expect(esClient.create).not.toHaveBeenCalled();
    });

    it('goes back through the storage adapter when the alias is gone', async () => {
      await batchClient.createEventBatch('exec-1', batch(0));
      esClient.create.mockRejectedValueOnce(
        Object.assign(new Error('missing'), { statusCode: 404, meta: { statusCode: 404 } })
      );
      await expect(batchClient.createEventBatch('exec-1', batch(1))).rejects.toThrow('missing');

      await batchClient.createEventBatch('exec-1', batch(1));

      expect(mockBatchStorageClient.index).toHaveBeenCalledTimes(2);
    });

    it('does not touch the execution document', async () => {
      await batchClient.createEventBatch('exec-1', batch(0));

      expect(esClient.update).not.toHaveBeenCalled();
    });
  });

  describe('publishBatchCount', () => {
    let esClient: MockEsClient;
    let countClient: AgentExecutionClient;

    beforeEach(() => {
      esClient = elasticsearchServiceMock.createElasticsearchClient();
      countClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });
    });

    it('raises batch_count to the given value, never lowering it', async () => {
      await countClient.publishBatchCount('exec-1', 3);

      const [request] = esClient.update.mock.calls[0];
      expect(request).toMatchObject({
        index: agentExecutionIndexName,
        id: 'exec-1',
        retry_on_conflict: 3,
      });
      const script = updateScript(esClient);
      expect(script.params).toEqual({ batch_count: 3 });
      expect(script.source).toContain('ctx._source.batch_count < params.batch_count');
    });

    it('publishes batch counts without checking the index mappings', async () => {
      await countClient.publishBatchCount('exec-1', 1);
      await countClient.publishBatchCount('exec-1', 2);

      expect(mockStorageClient.reconcileMappings).not.toHaveBeenCalled();
    });

    it('propagates a second strict mapping rejection without another retry', async () => {
      const retryError = strictMappingError();
      esClient.update.mockRejectedValueOnce(strictMappingError()).mockRejectedValueOnce(retryError);
      await expect(countClient.publishBatchCount('exec-1', 1)).rejects.toBe(retryError);
      expect(mockStorageClient.reconcileMappings).toHaveBeenCalledTimes(1);
      expect(esClient.update).toHaveBeenCalledTimes(2);
    });

    it('reconciles again after a failed reconciliation', async () => {
      esClient.update
        .mockRejectedValueOnce(strictMappingError())
        .mockRejectedValueOnce(strictMappingError());
      mockStorageClient.reconcileMappings.mockRejectedValueOnce(new Error('boom'));
      await expect(countClient.publishBatchCount('exec-1', 1)).rejects.toThrow('boom');
      expect(esClient.update).toHaveBeenCalledTimes(1);

      await countClient.publishBatchCount('exec-1', 1);

      expect(mockStorageClient.reconcileMappings).toHaveBeenCalledTimes(2);
      expect(esClient.update).toHaveBeenCalledTimes(3);
    });
  });

  describe('get', () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const getClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });

    it("passes the caller's abort signal to the read", async () => {
      const { signal } = new AbortController();
      esClient.get.mockRejectedValueOnce(
        Object.assign(new Error('not found'), { meta: { statusCode: 404 } })
      );

      expect(await getClient.get('gone', { signal })).toBeUndefined();
      expect(esClient.get).toHaveBeenCalledWith(expect.objectContaining({ id: 'gone' }), {
        signal,
      });
    });

    const baseSource = {
      execution_id: 'exec-1',
      '@timestamp': '2026-01-01T00:00:00.000Z',
      status: ExecutionStatus.completed,
      agent_id: 'agent-1',
      space_id: 'default',
      agent_params: { nextInput: { message: 'hello' } },
    };

    it('returns the stored response', async () => {
      esClient.get.mockResolvedValueOnce({
        _source: { ...baseSource, batch_count: 1, response: { message: 'done' } },
      } as never);

      expect((await getClient.get('exec-1'))?.response).toEqual({ message: 'done' });
    });

    it('falls back to the round_complete event of an execution stored inline', async () => {
      const roundComplete = {
        type: ChatEventType.roundComplete,
        data: { round: { response: { message: 'old' } } },
      };
      esClient.get.mockResolvedValueOnce({
        _source: { ...baseSource, events: [chunkEvent('a'), roundComplete] },
      } as never);

      expect((await getClient.get('exec-1'))?.response).toEqual({ message: 'old' });
    });

    it('omits inline events by default', async () => {
      esClient.get.mockResolvedValueOnce({
        _source: { ...baseSource, event_count: 1, events: [chunkEvent('a')] },
      } as never);

      const execution = await getClient.get('exec-1');

      expect(execution).not.toHaveProperty('events');
      expect(execution).not.toHaveProperty('eventCount');
    });

    it('includes legacy inline events on request without reading batches', async () => {
      const events = [chunkEvent('a')];
      esClient.get.mockResolvedValueOnce({ _source: { ...baseSource, events } } as never);

      const execution = await getClient.get('exec-1', { includeEvents: true });

      expect(execution?.events).toEqual(events);
      expect(esClient.mget).not.toHaveBeenCalled();
    });

    it('includes the published batches of a running execution in order on request', async () => {
      esClient.get.mockResolvedValueOnce({
        _source: { ...baseSource, status: ExecutionStatus.running, batch_count: 2 },
      } as never);
      esClient.mget.mockResolvedValueOnce({
        docs: ['a', 'b'].map((text) => ({ found: true, _source: { events: [chunkEvent(text)] } })),
      } as never);

      const execution = await getClient.get('exec-1', { includeEvents: true });

      expect(execution?.events).toEqual([chunkEvent('a'), chunkEvent('b')]);
      expect(esClient.get).toHaveBeenCalledTimes(1);
    });

    it('retries a gap from the missing batch without moving the snapshot boundary', async () => {
      jest.useFakeTimers();
      try {
        esClient.get.mockResolvedValueOnce({
          _source: { ...baseSource, status: ExecutionStatus.running, batch_count: 2 },
        } as never);
        esClient.mget
          .mockResolvedValueOnce({
            docs: [{ found: true, _source: { events: [chunkEvent('a')] } }, { found: false }],
          } as never)
          .mockResolvedValueOnce({
            docs: [{ found: true, _source: { events: [chunkEvent('b')] } }],
          } as never);

        const snapshot = getClient.get('exec-1', { includeEvents: true });
        await jest.runAllTimersAsync();

        expect((await snapshot)?.events).toEqual([chunkEvent('a'), chunkEvent('b')]);
        expect(esClient.get).toHaveBeenCalledTimes(1);
        expect(esClient.mget.mock.calls[1][0]).toMatchObject({ ids: ['exec-1:1'] });
      } finally {
        jest.useRealTimers();
      }
    });

    it('rejects an incomplete snapshot instead of returning a partial history', async () => {
      jest.useFakeTimers();
      try {
        esClient.get.mockResolvedValueOnce({ _source: { ...baseSource, batch_count: 2 } } as never);
        esClient.mget.mockResolvedValue({ docs: [{ found: false }] } as never);

        await Promise.all([
          expect(getClient.get('exec-1', { includeEvents: true })).rejects.toThrow('exec-1'),
          jest.runAllTimersAsync(),
        ]);
      } finally {
        jest.useRealTimers();
      }
    });

    it('has no response while the execution has not completed', async () => {
      esClient.get.mockResolvedValueOnce({
        _source: { ...baseSource, status: ExecutionStatus.running, batch_count: 1 },
      } as never);

      expect(await getClient.get('exec-1')).not.toHaveProperty('response');
      expect(esClient.mget).not.toHaveBeenCalled();
    });
  });

  describe('readEvents', () => {
    let esClient: MockEsClient;
    let readClient: AgentExecutionClient;

    const [e0, e1, e2, e3] = ['a', 'b', 'c', 'd'].map(chunkEvent);

    const executionSource = (source: Record<string, unknown>) =>
      esClient.get.mockResolvedValueOnce({ _source: source } as never);

    const batchDoc = (sequence: number, events: ChatEvent[]) => ({
      _index: agentExecutionEventBatchIndexName,
      _id: `exec-1:${sequence}`,
      found: true,
      _source: {
        execution_id: 'exec-1',
        sequence,
        '@timestamp': '2026-01-01T00:00:00.000Z',
        events,
      },
    });

    const sequenceOf = (id: string) => Number(id.split(':')[1]);

    beforeEach(() => {
      esClient = elasticsearchServiceMock.createElasticsearchClient();
      readClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });
    });

    it('inline: returns the events from the given position and the new cursor', async () => {
      executionSource({ status: ExecutionStatus.running, events: [e0, e1, e2] });

      await expect(readClient.readEvents('exec-1', 1)).resolves.toEqual({
        events: [e1, e2],
        cursor: 3,
      });
      expect(esClient.mget).not.toHaveBeenCalled();
    });

    it('reads the execution without anything but the fields it needs', async () => {
      executionSource({ status: ExecutionStatus.running, batch_count: 0 });

      await readClient.readEvents('exec-1');

      const [request] = esClient.get.mock.calls[0];
      expect(request).toMatchObject({
        index: agentExecutionIndexName,
        id: 'exec-1',
        _source_includes: ['batch_count', 'events'],
      });
    });

    it('batches: reads the batches from the cursor up to batch_count, in order', async () => {
      const { signal } = new AbortController();
      executionSource({ status: ExecutionStatus.running, batch_count: 3 });
      esClient.mget.mockResolvedValueOnce({
        docs: [batchDoc(1, [e1, e2]), batchDoc(2, [e3])],
      } as never);

      await expect(readClient.readEvents('exec-1', 1, signal)).resolves.toEqual({
        events: [e1, e2, e3],
        cursor: 3,
      });
      expect(esClient.mget).toHaveBeenCalledWith(
        {
          index: agentExecutionEventBatchIndexName,
          ids: ['exec-1:1', 'exec-1:2'],
        },
        { signal }
      );
    });

    it.each([
      ['the cursor is already at batch_count', 2, 2],
      ['no batch was written yet', 0, 0],
    ])('batches: reads nothing when %s', async (_, batchCount, from) => {
      executionSource({ status: ExecutionStatus.running, batch_count: batchCount });

      await expect(readClient.readEvents('exec-1', from)).resolves.toEqual({
        events: [],
        cursor: from,
      });
      expect(esClient.mget).not.toHaveBeenCalled();
    });

    it('batches: stops at a missing batch and does not move the cursor past it', async () => {
      executionSource({ status: ExecutionStatus.running, batch_count: 4 });
      esClient.mget.mockResolvedValueOnce({
        docs: [
          batchDoc(1, [e1]),
          { _index: agentExecutionEventBatchIndexName, _id: 'exec-1:2', found: false },
          batchDoc(3, [e3]),
        ],
      } as never);

      await expect(readClient.readEvents('exec-1', 1)).resolves.toEqual({
        events: [e1],
        cursor: 2,
      });
    });

    it('batches: treats a missing batch index as missing batches', async () => {
      executionSource({ status: ExecutionStatus.running, batch_count: 1 });
      esClient.mget.mockResolvedValueOnce({
        docs: [
          {
            _index: agentExecutionEventBatchIndexName,
            _id: 'exec-1:0',
            error: { type: 'index_not_found_exception', reason: 'no such index' },
          },
        ],
      } as never);

      await expect(readClient.readEvents('exec-1', 0)).resolves.toEqual({ events: [], cursor: 0 });
    });

    it('batches: throws on any other per-document error', async () => {
      executionSource({ status: ExecutionStatus.running, batch_count: 1 });
      esClient.mget.mockResolvedValueOnce({
        docs: [
          {
            _index: agentExecutionEventBatchIndexName,
            _id: 'exec-1:0',
            error: { type: 'shard_failure', reason: 'boom' },
          },
        ],
      } as never);

      await expect(readClient.readEvents('exec-1', 0)).rejects.toThrow('boom');
    });

    it('batches: reads more batches than one page', async () => {
      const batchCount = EVENT_BATCH_READ_PAGE_SIZE + 1;
      executionSource({ status: ExecutionStatus.running, batch_count: batchCount });
      esClient.mget.mockImplementation((async ({ ids }: { ids: string[] }) => ({
        docs: ids.map((id) => batchDoc(sequenceOf(id), [chunkEvent(id)])),
      })) as never);

      const { events, cursor } = await readClient.readEvents('exec-1', 0);

      expect(esClient.mget).toHaveBeenCalledTimes(2);
      expect(events).toHaveLength(batchCount);
      expect(events[batchCount - 1]).toEqual(chunkEvent(`exec-1:${batchCount - 1}`));
      expect(cursor).toBe(batchCount);
    });

    it('batches: keeps the pages already read when a later page reports a missing index', async () => {
      const batchCount = EVENT_BATCH_READ_PAGE_SIZE + 1;
      executionSource({ status: ExecutionStatus.running, batch_count: batchCount });
      esClient.mget
        .mockImplementationOnce((async ({ ids }: { ids: string[] }) => ({
          docs: ids.map((id) => batchDoc(sequenceOf(id), [e0])),
        })) as never)
        .mockRejectedValueOnce(notFoundError());

      const { events, cursor } = await readClient.readEvents('exec-1', 0);

      expect(events).toHaveLength(EVENT_BATCH_READ_PAGE_SIZE);
      expect(cursor).toBe(EVENT_BATCH_READ_PAGE_SIZE);
    });

    it('batches: rethrows a read error that is not a missing index', async () => {
      executionSource({ status: ExecutionStatus.running, batch_count: 1 });
      const boom = Object.assign(new Error('boom'), { meta: { statusCode: 500 } });
      esClient.mget.mockRejectedValueOnce(boom);

      await expect(readClient.readEvents('exec-1', 0)).rejects.toBe(boom);
    });

    it('throws when the execution does not exist', async () => {
      esClient.get.mockRejectedValueOnce(notFoundError());

      await expect(readClient.readEvents('gone')).rejects.toThrow('Execution gone not found');
    });
  });

  describe('peek', () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const peekClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });

    const stored = (source: Record<string, unknown>) =>
      esClient.get.mockResolvedValueOnce({ _source: source } as never);

    it('reads only the snapshot fields, including the agent id', async () => {
      stored({ status: ExecutionStatus.running, event_count: 2 });

      await peekClient.peek('exec-1');

      const [request] = esClient.get.mock.calls[0];
      expect(request).toMatchObject({ id: 'exec-1' });
      expect((request as { _source_includes: string[] })._source_includes).toEqual(
        expect.arrayContaining(['status', 'event_count', 'agent_id', 'owner'])
      );
    });

    it('returns the agent id and the owner so a sub-agent can act for, and be attributed to, its parent', async () => {
      const owner = { id: 'profile-alice', username: 'alice' };
      stored({
        status: ExecutionStatus.running,
        event_count: 3,
        agent_id: 'parent-agent',
        agent_params: { conversationId: 'conv-1' },
        owner,
      });

      expect(await peekClient.peek('exec-1')).toEqual({
        status: ExecutionStatus.running,
        cursor: 3,
        agentId: 'parent-agent',
        conversationId: 'conv-1',
        owner,
        rootExecutionId: 'exec-1',
      });
    });

    it('returns the abort reason, read without the events', async () => {
      const abortReason = {
        source: 'api' as const,
        actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
      };
      stored({ status: ExecutionStatus.aborted, event_count: 4, abort_reason: abortReason });

      expect(await peekClient.peek('exec-1')).toEqual({
        status: ExecutionStatus.aborted,
        cursor: 4,
        abortReason,
        rootExecutionId: 'exec-1',
      });
      const [request] = esClient.get.mock.calls[0];
      const { _source_includes: sourceIncludes } = request as { _source_includes: string[] };
      expect(sourceIncludes).toContain('abort_reason');
      expect(sourceIncludes).not.toContain('events');
    });

    it('returns the root execution stamped on the document', async () => {
      stored({ status: ExecutionStatus.running, root_execution_id: 'root-1' });

      expect(await peekClient.peek('exec-1')).toMatchObject({ rootExecutionId: 'root-1' });
    });

    it('omits the optional fields the document lacks, and treats it as its own root', async () => {
      stored({ status: ExecutionStatus.scheduled });

      expect(await peekClient.peek('exec-1')).toEqual({
        status: ExecutionStatus.scheduled,
        cursor: 0,
        rootExecutionId: 'exec-1',
      });
    });

    it('returns the batch count as cursor for an execution stored in batches', async () => {
      stored({ status: ExecutionStatus.running, batch_count: 3 });

      expect((await peekClient.peek('exec-1'))?.cursor).toBe(3);
      const [request] = esClient.get.mock.calls[0];
      expect((request as { _source_includes: string[] })._source_includes).toContain('batch_count');
    });

    it('returns the event count as cursor for an execution stored inline', async () => {
      stored({ status: ExecutionStatus.running, event_count: 5 });

      expect((await peekClient.peek('exec-1'))?.cursor).toBe(5);
    });

    it('returns undefined for a missing execution and rethrows other errors', async () => {
      esClient.get.mockRejectedValueOnce(
        Object.assign(new Error('not found'), { meta: { statusCode: 404 } })
      );
      expect(await peekClient.peek('gone')).toBeUndefined();

      const boom = Object.assign(new Error('boom'), { meta: { statusCode: 500 } });
      esClient.get.mockRejectedValueOnce(boom);
      await expect(peekClient.peek('exec-1')).rejects.toBe(boom);
    });
  });

  describe('delete', () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const deleteClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });

    it('delete removes the execution document and ignores a missing one', async () => {
      esClient.delete.mockResolvedValueOnce({} as never);
      await deleteClient.delete('e1');
      expect(esClient.delete).toHaveBeenCalledWith({ index: agentExecutionIndexName, id: 'e1' });

      esClient.delete.mockRejectedValueOnce(
        Object.assign(new Error('not found'), { meta: { statusCode: 404 } })
      );
      await expect(deleteClient.delete('e1')).resolves.toBeUndefined();

      const boom = Object.assign(new Error('boom'), { meta: { statusCode: 500 } });
      esClient.delete.mockRejectedValueOnce(boom);
      await expect(deleteClient.delete('e1')).rejects.toBe(boom);
    });
  });
});
