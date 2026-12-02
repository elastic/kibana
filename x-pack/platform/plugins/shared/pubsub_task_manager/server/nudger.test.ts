/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { createNudge } from './nudger';

type RunSoon = TaskManagerStartContract['runSoon'];

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const consumers = [
  { topic: 'orders', consumer: 'ordersPlugin.audit' },
  { topic: 'orders', consumer: 'billingPlugin.invoice' },
  { topic: 'shipments', consumer: 'ordersPlugin.audit' },
];

/** A Task Manager that records `runSoon` calls and fails them as told. */
const createTaskManager = (fail: (taskId: string) => Error | undefined = () => undefined) => {
  const nudged: Array<{ taskId: string; options: Parameters<RunSoon>[1] }> = [];
  const runSoon: RunSoon = async (taskId, options) => {
    nudged.push({ taskId, options });
    const error = fail(taskId);
    if (error) {
      throw error;
    }
    return { id: taskId, forced: false };
  };
  return { taskManager: { runSoon }, nudged };
};

describe('createNudge', () => {
  it("asks Task Manager to run the tasks of the topic's consumers now", async () => {
    const { taskManager, nudged } = createTaskManager();
    const nudge = createNudge({ consumers, taskManager, logger: loggerMock.create() });

    nudge('orders');
    nudge('unknown');
    await flush();

    expect(nudged).toEqual([
      { taskId: 'pubsub:ordersPlugin.audit:orders', options: { requestImmediateClaim: true } },
      { taskId: 'pubsub:billingPlugin.invoice:orders', options: { requestImmediateClaim: true } },
    ]);
  });

  it('ignores tasks that are already running and only logs other failures at debug level', async () => {
    const logger = loggerMock.create();
    const { taskManager, nudged } = createTaskManager((taskId) =>
      taskId.startsWith('pubsub:ordersPlugin')
        ? new TaskAlreadyRunningError(taskId)
        : new Error('es unavailable')
    );
    const nudge = createNudge({ consumers, taskManager, logger });

    nudge('orders');
    await flush();

    expect(nudged).toHaveLength(2);
    expect(loggerMock.collect(logger).debug).toEqual([
      [expect.stringContaining('pubsub:billingPlugin.invoice:orders": es unavailable')],
    ]);
  });
});
