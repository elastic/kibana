/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';

import { appContextService } from '../../services/app_context';

import { runUpgradeLatestPackages } from './run_upgrade_latest_packages';
import { scheduleUpgradeLatestPackagesTask } from './schedule';

import { registerUpgradeLatestPackagesTask, UPGRADE_LATEST_PACKAGES_TASK_TYPE } from '.';

jest.mock('../../services/app_context');
jest.mock('./run_upgrade_latest_packages', () => ({
  runUpgradeLatestPackages: jest.fn(),
}));

describe('upgrade latest packages task', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers a task type that runs the upgrade with the abort signal', async () => {
    const taskManagerSetup = taskManagerMock.createSetup();
    const logger = loggingSystemMock.createLogger();
    jest.mocked(appContextService.getLogger).mockReturnValue(logger);

    registerUpgradeLatestPackagesTask(taskManagerSetup);

    const [[definitions]] = jest.mocked(taskManagerSetup.registerTaskDefinitions).mock.calls;
    const definition = definitions[UPGRADE_LATEST_PACKAGES_TASK_TYPE];
    expect(definition).toEqual(expect.objectContaining({ timeout: '10m', maxAttempts: 1 }));

    const { signal } = new AbortController();
    const runner = definition.createTaskRunner({
      taskInstance: {} as ConcreteTaskInstance,
      signal,
      executionUuid: 'execution-id',
      setCustomTaskRunEventFields: jest.fn(),
    });
    await runner.run();

    expect(runUpgradeLatestPackages).toHaveBeenCalledWith({ signal, logger });
  });

  it('schedules the task to recur every hour', async () => {
    const taskManagerStart = taskManagerMock.createStart();

    await scheduleUpgradeLatestPackagesTask(taskManagerStart);

    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'fleet:upgrade_latest_packages:1.0.0',
        taskType: 'fleet:upgrade_latest_packages',
        schedule: { interval: '60m' },
      })
    );
  });
});
