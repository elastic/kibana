/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { createRootWithCorePlugins, createTestServers } from '@kbn/core-test-helpers-kbn-server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import type { IndexStorageSettings } from '@kbn/storage-adapter';
import { StorageIndexAdapter, types } from '@kbn/storage-adapter';
import type { ChatEvent } from '@kbn/agent-builder-common';
import { AgentExecutionMode, ChatEventType, ExecutionStatus } from '@kbn/agent-builder-common';
import type { AgentExecutionClient } from '../agent_execution_client';
import { createAgentExecutionClient } from '../agent_execution_client';
import { agentExecutionIndexName } from '../agent_execution_storage';
import { agentExecutionEventBatchIndexName } from '../agent_execution_event_batch_storage';

const timestamp = '2026-01-01T00:00:00.000Z';

const chunkEvent = (text: string): ChatEvent =>
  ({
    type: ChatEventType.messageChunk,
    data: { message_id: 'm1', text_chunk: text },
  }) as ChatEvent;

const [e0, e1, e2] = ['a', 'b', 'c'].map(chunkEvent);

const createParams = (executionId: string) =>
  ({
    executionId,
    agentId: 'agent-1',
    spaceId: 'default',
    agentParams: { nextInput: { message: 'hello' } },
    executionMode: AgentExecutionMode.conversation,
  }) as const;

/** The executions index as a version without batch storage created it. */
const previousStorageSettings = {
  name: agentExecutionIndexName,
  schema: {
    properties: {
      execution_id: types.keyword({}),
      '@timestamp': types.date({}),
      status: types.keyword({}),
      agent_id: types.keyword({}),
      space_id: types.keyword({}),
      agent_params: types.object({ dynamic: false, properties: {} }),
      event_count: types.long({}),
      events: types.object({ dynamic: false, properties: {} }),
    },
  },
} satisfies IndexStorageSettings;

interface PreviousExecutionProperties {
  execution_id: string;
  '@timestamp': string;
  status: ExecutionStatus;
  agent_id: string;
  space_id: string;
  agent_params: Record<string, unknown>;
  event_count: number;
  events: ChatEvent[];
}

describe('AgentExecutionClient against Elasticsearch', () => {
  let manageES: TestElasticsearchUtils;
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let esClient: ElasticsearchClient;
  let logger: Logger;
  let client: AgentExecutionClient;

  // The test cluster refuses wildcard deletions, so the indices are resolved first.
  const deleteIndices = async (
    names = [agentExecutionIndexName, agentExecutionEventBatchIndexName]
  ) => {
    const indices = await esClient.indices.get({
      index: names.map((name) => `${name}-*`),
      allow_no_indices: true,
      expand_wildcards: ['open', 'hidden'],
    });
    for (const index of Object.keys(indices)) {
      await esClient.indices.delete({ index });
    }
  };

  const storedSource = async (executionId: string) => {
    const { _source: source } = await esClient.get<Record<string, unknown>>({
      index: agentExecutionIndexName,
      id: executionId,
    });
    return source;
  };

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    manageES = await startES();
    // Core only: the client needs nothing from Kibana but its Elasticsearch client.
    root = createRootWithCorePlugins({}, { oss: true });
    await root.preboot();
    await root.setup();
    const coreStart = await root.start();
    esClient = coreStart.elasticsearch.client.asInternalUser;
    logger = root.logger.get('agent-execution-client-test');
  });

  afterAll(async () => {
    await root?.shutdown();
    await manageES?.stop();
  });

  beforeEach(async () => {
    await deleteIndices();
    client = createAgentExecutionClient({ logger, esClient });
  });

  it('stores batches and reads them back in order', async () => {
    await client.create(createParams('exec-1'));
    await client.updateStatus('exec-1', ExecutionStatus.running, { batchCount: 0 });
    await client.createEventBatch('exec-1', { sequence: 0, timestamp, events: [e0, e1] });
    await client.createEventBatch('exec-1', { sequence: 1, timestamp, events: [e2] });
    await client.publishBatchCount('exec-1', 2);

    expect((await client.peek('exec-1'))?.cursor).toBe(2);
    await expect(client.readEvents('exec-1', 0)).resolves.toEqual({
      events: [e0, e1, e2],
      cursor: 2,
    });
    await expect(client.readEvents('exec-1', 1)).resolves.toEqual({ events: [e2], cursor: 2 });
  });

  it('supports nested queries by event type', async () => {
    await client.createEventBatch('exec-1', { sequence: 0, timestamp, events: [e0, e1] });
    await esClient.indices.refresh({ index: agentExecutionEventBatchIndexName });

    const { count } = await esClient.count({
      index: agentExecutionEventBatchIndexName,
      query: {
        nested: {
          path: 'events',
          query: { term: { 'events.type': ChatEventType.messageChunk } },
        },
      },
    });
    expect(count).toBe(1);
  });

  it('does not return a batch that was created but not published yet', async () => {
    await client.create(createParams('exec-1'));
    await client.updateStatus('exec-1', ExecutionStatus.running, { batchCount: 0 });
    await client.createEventBatch('exec-1', { sequence: 0, timestamp, events: [e0] });

    await expect(client.readEvents('exec-1', 0)).resolves.toEqual({ events: [], cursor: 0 });
  });

  it('keeps the first content of a batch written twice', async () => {
    await client.create(createParams('exec-1'));
    await client.createEventBatch('exec-1', { sequence: 0, timestamp, events: [e0] });
    await expect(
      client.createEventBatch('exec-1', { sequence: 0, timestamp, events: [e1] })
    ).resolves.toBeUndefined();
    // The same conflict on the first write of a client, which goes through the storage adapter.
    await expect(
      createAgentExecutionClient({ logger, esClient }).createEventBatch('exec-1', {
        sequence: 0,
        timestamp,
        events: [e2],
      })
    ).resolves.toBeUndefined();
    await client.publishBatchCount('exec-1', 1);

    await expect(client.readEvents('exec-1', 0)).resolves.toEqual({ events: [e0], cursor: 1 });
  });

  it('reads no events while the batch index does not exist', async () => {
    await client.create(createParams('exec-1'));
    await client.publishBatchCount('exec-1', 1);

    await expect(client.readEvents('exec-1', 0)).resolves.toEqual({ events: [], cursor: 0 });
  });

  it('stops reading at a batch that is missing', async () => {
    await client.create(createParams('exec-1'));
    await client.createEventBatch('exec-1', { sequence: 0, timestamp, events: [e0] });
    await client.createEventBatch('exec-1', { sequence: 2, timestamp, events: [e2] });
    await client.publishBatchCount('exec-1', 3);

    await expect(client.readEvents('exec-1', 0)).resolves.toEqual({ events: [e0], cursor: 1 });
  });

  it('recreates the batch index when it was deleted during a run', async () => {
    await client.create(createParams('exec-1'));
    await client.createEventBatch('exec-1', { sequence: 0, timestamp, events: [e0] });
    await deleteIndices([agentExecutionEventBatchIndexName]);

    await expect(
      client.createEventBatch('exec-1', { sequence: 1, timestamp, events: [e1] })
    ).rejects.toThrow();
    // The worker retries a batch that could not be created.
    await client.createEventBatch('exec-1', { sequence: 1, timestamp, events: [e1] });
    await client.publishBatchCount('exec-1', 2);

    await expect(client.readEvents('exec-1', 1)).resolves.toEqual({ events: [e1], cursor: 2 });
  });

  it('never lowers batch_count', async () => {
    await client.create(createParams('exec-1'));
    await client.publishBatchCount('exec-1', 3);
    await client.publishBatchCount('exec-1', 1);

    expect((await client.peek('exec-1'))?.cursor).toBe(3);
  });

  it('stores the response with the completed status', async () => {
    await client.create(createParams('exec-1'));
    await client.updateStatus('exec-1', ExecutionStatus.completed, {
      response: { message: 'done' },
      batchCount: 1,
    });

    expect(await client.get('exec-1')).toMatchObject({
      status: ExecutionStatus.completed,
      response: { message: 'done' },
    });
  });

  it('keeps an aborted execution aborted, with its batch count and without a response', async () => {
    await client.create(createParams('exec-1'));
    await client.updateStatus('exec-1', ExecutionStatus.aborted, {
      abortReason: { source: 'api' },
    });

    await client.updateStatus('exec-1', ExecutionStatus.running, { batchCount: 0 });
    expect(await storedSource('exec-1')).toMatchObject({
      status: ExecutionStatus.aborted,
      batch_count: 0,
    });

    await client.updateStatus('exec-1', ExecutionStatus.completed, {
      response: { message: 'done' },
      batchCount: 2,
    });
    const source = await storedSource('exec-1');
    expect(source).toMatchObject({ status: ExecutionStatus.aborted, batch_count: 2 });
    expect(source).not.toHaveProperty('response');
  });

  it('writes the new fields to an execution created under an older mapping', async () => {
    const previousStorage = new StorageIndexAdapter<
      typeof previousStorageSettings,
      PreviousExecutionProperties
    >(esClient, logger, previousStorageSettings);
    await previousStorage.getClient().index({
      id: 'exec-old',
      refresh: false,
      document: {
        execution_id: 'exec-old',
        '@timestamp': timestamp,
        status: ExecutionStatus.scheduled,
        agent_id: 'agent-1',
        space_id: 'default',
        agent_params: {},
        event_count: 0,
        events: [],
      },
    });
    // The strict mapping refuses a field it does not know.
    await expect(
      esClient.update({
        index: agentExecutionIndexName,
        id: 'exec-old',
        doc: { batch_count: 0 },
      })
    ).rejects.toThrow(/strict_dynamic_mapping_exception/);

    await client.updateStatus('exec-old', ExecutionStatus.running, { batchCount: 0 });

    expect(await storedSource('exec-old')).toMatchObject({
      status: ExecutionStatus.running,
      batch_count: 0,
    });
  });
});
