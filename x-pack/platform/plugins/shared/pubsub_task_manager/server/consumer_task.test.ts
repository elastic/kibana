/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { PubSubDurableConsumer } from '@kbn/core/server';
import type { RunContext, TaskDefinitionRegistry } from '@kbn/task-manager-plugin/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import {
  FAILURE_DELAY_MS,
  getTaskType,
  registerConsumerTaskType,
  runConsumerBatch,
} from './consumer_task';

type BatchResult = Awaited<ReturnType<PubSubDurableConsumer['processBatch']>>;
type BatchOptions = Parameters<PubSubDurableConsumer['processBatch']>[0];

const NOW = new Date('2026-12-02T10:00:00.000Z');
const CAUGHT_UP: BatchResult = { delivered: 0, hasMore: false };

/** A consumer that returns the given batch results in order, then reports it is caught up. */
const createConsumer = (results: readonly BatchResult[], topic = 'orders') => {
  const pending = [...results];
  const batches: BatchOptions[] = [];
  const consumer: PubSubDurableConsumer = {
    topic,
    consumer: 'ordersPlugin.audit',
    processBatch: async (options) => {
      batches.push(options);
      return pending.shift() ?? CAUGHT_UP;
    },
  };
  return { consumer, batches };
};

const run = (consumer: PubSubDurableConsumer, logger = loggerMock.create()) =>
  runConsumerBatch({
    consumer,
    signal: new AbortController().signal,
    logger,
    now: () => NOW,
  });

describe('runConsumerBatch', () => {
  it('runs again right away while the batch left events behind', async () => {
    const { consumer } = createConsumer([{ delivered: 100, hasMore: true }]);

    expect(await run(consumer)).toEqual({ state: {}, runAt: NOW });
  });

  it('waits for the next interval once caught up', async () => {
    const { consumer } = createConsumer([{ delivered: 3, hasMore: false }]);

    expect(await run(consumer)).toEqual({ state: {} });
  });

  it('runs again after a fixed delay when the handler failed, and logs the failure', async () => {
    const logger = loggerMock.create();
    const { consumer } = createConsumer([
      { delivered: 1, hasMore: false, error: new Error('handler down') },
    ]);

    expect(await run(consumer, logger)).toEqual({
      state: {},
      runAt: new Date(NOW.getTime() + FAILURE_DELAY_MS),
    });
    expect(loggerMock.collect(logger).warn).toEqual([[expect.stringContaining('handler down')]]);
  });

  it('waits for the next interval when another runner moved the cursor', async () => {
    const { consumer } = createConsumer([{ delivered: 2, hasMore: false, lostCursor: true }]);

    expect(await run(consumer)).toEqual({ state: {} });
  });
});

describe('registerConsumerTaskType', () => {
  const register = (served: readonly PubSubDurableConsumer[]) => {
    let definitions: TaskDefinitionRegistry = {};
    registerConsumerTaskType({
      taskManager: {
        registerTaskDefinitions: (registered) => {
          definitions = { ...definitions, ...registered };
        },
      },
      consumer: 'ordersPlugin.audit',
      getConsumer: (topic) => served.find((consumer) => consumer.topic === topic),
      logger: loggerMock.create(),
    });
    return definitions;
  };

  const runTask = (definitions: TaskDefinitionRegistry, topic: string, signal: AbortSignal) => {
    const context: RunContext = {
      taskInstance: {
        id: `pubsub:ordersPlugin.audit:${topic}`,
        taskType: getTaskType('ordersPlugin.audit'),
        params: { topic },
        state: {},
        attempts: 0,
        status: TaskStatus.Running,
        scheduledAt: NOW,
        runAt: NOW,
        startedAt: NOW,
        retryAt: null,
        ownerId: null,
      },
      signal,
      executionUuid: 'execution',
      setCustomTaskRunEventFields: () => {},
    };
    return definitions[getTaskType('ordersPlugin.audit')].createTaskRunner(context).run();
  };

  it('registers one task type per consumer, whose tasks run the batch of their topic with the task signal', async () => {
    const orders = createConsumer([{ delivered: 100, hasMore: true }], 'orders');
    const shipments = createConsumer([], 'shipments');
    const definitions = register([orders.consumer, shipments.consumer]);
    const { signal } = new AbortController();

    const result = await runTask(definitions, 'orders', signal);

    expect(Object.keys(definitions)).toEqual(['pubsub:ordersPlugin.audit']);
    expect(orders.batches).toEqual([{ signal }]);
    expect(shipments.batches).toEqual([]);
    expect(result).toEqual({ state: {}, runAt: expect.any(Date) });
  });

  it('does nothing until the next interval when this node does not serve the topic', async () => {
    const definitions = register([]);

    expect(await runTask(definitions, 'orders', new AbortController().signal)).toEqual({
      state: {},
    });
  });
});
