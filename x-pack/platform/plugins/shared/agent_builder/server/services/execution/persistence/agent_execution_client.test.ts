/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { EventActorType, AgentExecutionMode, ExecutionStatus } from '@kbn/agent-builder-common';

const mockStorageClient = {
  index: jest.fn(),
};

jest.mock('./agent_execution_storage', () => ({
  ...jest.requireActual('./agent_execution_storage'),
  createStorage: () => ({ getClient: () => mockStorageClient }),
}));

import { createAgentExecutionClient } from './agent_execution_client';
import { agentExecutionIndexName } from './agent_execution_storage';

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
  });

  describe('create', () => {
    it('indexes the document with an atomic create', async () => {
      await client.create(createParams);

      expect(mockStorageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'exec-1', op_type: 'create', refresh: false })
      );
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
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const statusClient = createAgentExecutionClient({ logger: loggerMock.create(), esClient });

    it('writes the status and the error through a script that keeps aborted sticky', async () => {
      await statusClient.updateStatus('exec-1', ExecutionStatus.failed, {
        error: { code: 'internalError', message: 'boom' } as never,
      });

      expect(esClient.update).toHaveBeenCalledTimes(1);
      const [request] = esClient.update.mock.calls[0];
      expect(request).toMatchObject({ id: 'exec-1' });
      const script = (request as { script: { source: string; params: Record<string, unknown> } })
        .script;
      expect(script.params).toEqual({
        status: ExecutionStatus.failed,
        error: { code: 'internalError', message: 'boom' },
        abort_reason: null,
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

      const [request] = esClient.update.mock.calls[0];
      expect((request as { script: { params: unknown } }).script.params).toEqual({
        status: ExecutionStatus.running,
        error: null,
        abort_reason: null,
      });
    });

    it('records the abort reason when given', async () => {
      const abortReason = {
        source: 'api' as const,
        actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
      };
      await statusClient.updateStatus('exec-1', ExecutionStatus.aborted, { abortReason });

      const [request] = esClient.update.mock.calls[0];
      expect((request as { script: { params: unknown } }).script.params).toEqual({
        status: ExecutionStatus.aborted,
        error: null,
        abort_reason: abortReason,
      });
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
        eventCount: 3,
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
        eventCount: 4,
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
        eventCount: 0,
        rootExecutionId: 'exec-1',
      });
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
