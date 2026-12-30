/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidV4 } from 'uuid';
import type { TestElasticsearchUtils, TestKibanaUtils } from '@kbn/core-test-helpers-kbn-server';
import type { TaskClaimingOpts } from '../queries/task_claiming';
import { TaskManagerPlugin, type TaskManagerStartContract } from '../plugin';
import { setupTestServers } from './lib';

// Runs immediately on claim, so the wait only exercises the real-time read of the delete, not a
// delay in the task itself.
jest.mock('../queries/task_claiming', () => {
  const actual = jest.requireActual('../queries/task_claiming');
  return {
    ...actual,
    // Register before TaskClaiming construction so partitionIntoClaimingBatches sees it.
    TaskClaiming: jest.fn().mockImplementation((opts: TaskClaimingOpts) => {
      opts.definitions.registerTaskDefinitions({
        waitForCompletionTestTask: {
          title: 'Wait For Completion Test Task',
          description: 'A one-off task that completes immediately, for the completion wait test.',
          timeout: '1m',
          maxAttempts: 1,
          createTaskRunner: () => ({
            async run() {
              return { state: {} };
            },
          }),
        },
      });
      return new actual.TaskClaiming(opts);
    }),
  };
});

const taskManagerStartSpy = jest.spyOn(TaskManagerPlugin.prototype, 'start');

describe('Task Manager waitForTaskCompletion (integration)', () => {
  let esServer: TestElasticsearchUtils;
  let kibanaServer: TestKibanaUtils;
  let taskManagerPlugin: TaskManagerStartContract;

  beforeAll(async () => {
    const setupResult = await setupTestServers({
      xpack: { task_manager: { poll_interval: 500 } },
    });
    esServer = setupResult.esServer;
    kibanaServer = setupResult.kibanaServer;

    expect(taskManagerStartSpy).toHaveBeenCalledTimes(1);
    taskManagerPlugin = taskManagerStartSpy.mock.results[0].value;
  });

  afterAll(async () => {
    if (kibanaServer) {
      await kibanaServer.stop();
    }
    if (esServer) {
      await esServer.stop();
    }
  });

  it('resolves true once a scheduled one-off task has run, via a real-time (un-refreshed) read', async () => {
    const id = uuidV4();
    await taskManagerPlugin.schedule({
      id,
      taskType: 'waitForCompletionTestTask',
      params: {},
      state: {},
    });

    const result = await taskManagerPlugin.waitForTaskCompletion(id, {
      signal: new AbortController().signal,
      timeoutMs: 30_000,
    });

    expect(result).toBe(true);
  });

  it('resolves false on timeout for a task scheduled far in the future', async () => {
    const id = uuidV4();
    await taskManagerPlugin.schedule({
      id,
      taskType: 'waitForCompletionTestTask',
      params: {},
      state: {},
      runAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    try {
      const result = await taskManagerPlugin.waitForTaskCompletion(id, {
        signal: new AbortController().signal,
        timeoutMs: 1_500,
      });

      expect(result).toBe(false);
    } finally {
      await taskManagerPlugin.removeIfExists(id);
    }
  });

  it('rejects when asked to wait on a recurring task', async () => {
    const id = uuidV4();
    await taskManagerPlugin.schedule({
      id,
      taskType: 'waitForCompletionTestTask',
      params: {},
      state: {},
      schedule: { interval: '1h' },
    });

    try {
      await expect(
        taskManagerPlugin.waitForTaskCompletion(id, {
          signal: new AbortController().signal,
          timeoutMs: 5_000,
        })
      ).rejects.toThrow(/does not support recurring tasks/);
    } finally {
      await taskManagerPlugin.removeIfExists(id);
    }
  });
});
