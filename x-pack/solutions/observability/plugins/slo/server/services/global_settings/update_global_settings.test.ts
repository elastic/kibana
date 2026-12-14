/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import type { SLOGlobalSettingsRepository } from './slo_global_settings_repository';
import { updateGlobalSettings } from './update_global_settings';

const SAVED_AT = new Date('2026-11-24T12:00:00.000Z');

describe('updateGlobalSettings', () => {
  let repository: jest.Mocked<
    Pick<SLOGlobalSettingsRepository, 'get' | 'getInstalledRounding' | 'save'>
  >;
  let taskManager: { runSoon: jest.Mock };
  let logger: MockedLogger;

  beforeEach(() => {
    repository = {
      get: jest.fn().mockResolvedValue({}),
      getInstalledRounding: jest.fn().mockResolvedValue({}),
      save: jest.fn(),
    };
    taskManager = { runSoon: jest.fn().mockResolvedValue({ id: 'task' }) };
    logger = loggingSystemMock.createLogger();
  });

  it('saves the SLI retention and returns the saved value as the effective setting', async () => {
    repository.save.mockResolvedValue({
      sliRetention: { enabled: true, periodDays: 200, updatedAt: SAVED_AT },
    });
    repository.get.mockResolvedValue({});

    const response = await updateGlobalSettings({
      repository,
      taskManager,
      logger,
      override: undefined,
      settings: { sliRetention: { enabled: true, periodDays: 200 } },
    });

    expect(repository.save).toHaveBeenCalledWith({
      sliRetention: { enabled: true, periodDays: 200 },
    });
    expect(response).toEqual({
      sliRetention: {
        enabled: true,
        periodDays: 200,
        updatedAt: SAVED_AT.toISOString(),
        effective: { enabled: true, periodDays: 200, source: 'settings' },
      },
      sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
    });
  });

  it('saves the SLI retention and keeps the kibana.yml override effective', async () => {
    repository.save.mockResolvedValue({
      sliRetention: { enabled: false, periodDays: 400, updatedAt: SAVED_AT },
    });
    repository.get.mockResolvedValue({});

    const response = await updateGlobalSettings({
      repository,
      taskManager,
      logger,
      override: { enabled: true, periodDays: 200 },
      settings: { sliRetention: { enabled: false, periodDays: 400 } },
    });

    expect(repository.save).toHaveBeenCalledWith({
      sliRetention: { enabled: false, periodDays: 400 },
    });
    expect(response).toEqual({
      sliRetention: {
        enabled: false,
        periodDays: 400,
        updatedAt: SAVED_AT.toISOString(),
        effective: { enabled: true, periodDays: 200, source: 'config' },
      },
      sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
    });
  });

  it('saves the SLI index rounding alone and returns every stored block', async () => {
    repository.save.mockResolvedValue({
      sliIndexRounding: { rounding: 'weekly', updatedAt: SAVED_AT },
    });
    repository.get.mockResolvedValue({
      sliRetention: { enabled: true, periodDays: 200, updatedAt: SAVED_AT },
    });

    const response = await updateGlobalSettings({
      repository,
      taskManager,
      logger,
      override: undefined,
      settings: { sliIndexRounding: { rounding: 'weekly' } },
    });

    expect(repository.save).toHaveBeenCalledWith({ sliIndexRounding: { rounding: 'weekly' } });
    expect(response).toEqual({
      sliRetention: {
        enabled: true,
        periodDays: 200,
        updatedAt: SAVED_AT.toISOString(),
        effective: { enabled: true, periodDays: 200, source: 'settings' },
      },
      sliIndexRounding: {
        rounding: 'weekly',
        source: 'settings',
        updatedAt: SAVED_AT.toISOString(),
        schedule: null,
      },
    });
  });

  it('returns the saved blocks when the stored settings cannot be read back', async () => {
    repository.save.mockResolvedValue({
      sliRetention: { enabled: true, periodDays: 400, updatedAt: SAVED_AT },
    });
    repository.get.mockResolvedValue({});

    const response = await updateGlobalSettings({
      repository,
      taskManager,
      logger,
      override: undefined,
      settings: { sliRetention: { enabled: true, periodDays: 400 } },
    });

    expect(response.sliRetention).toEqual({
      enabled: true,
      periodDays: 400,
      updatedAt: SAVED_AT.toISOString(),
      effective: { enabled: true, periodDays: 400, source: 'settings' },
    });
  });

  it('runs the resources reconcile task soon when the SLI index rounding is saved', async () => {
    await updateGlobalSettings({
      repository,
      taskManager,
      logger,
      settings: { sliIndexRounding: { rounding: 'daily' } },
    });

    expect(taskManager.runSoon).toHaveBeenCalledWith('slo:resources-reconcile-task:1.0.0');
  });

  it('does not run the resources reconcile task for the SLI retention alone', async () => {
    await updateGlobalSettings({
      repository,
      taskManager,
      logger,
      settings: { sliRetention: { enabled: true, periodDays: 200 } },
    });

    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  it.each([
    ['already running', new TaskAlreadyRunningError('task')],
    ['failing', new Error('boom')],
  ])('saves the settings when the reconcile task is %s', async (_, error) => {
    taskManager.runSoon.mockRejectedValue(error);

    await expect(
      updateGlobalSettings({
        repository,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      })
    ).resolves.toBeDefined();
    expect(repository.save).toHaveBeenCalled();
  });
});
