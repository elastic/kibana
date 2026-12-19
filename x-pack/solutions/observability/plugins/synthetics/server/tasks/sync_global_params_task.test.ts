/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  asyncGlobalParamsPropagation,
  SyncGlobalParamsPrivateLocationsTask,
} from './sync_global_params_task';
import * as getPrivateLocationsModule from '../synthetics_service/get_private_locations';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';

describe('asyncGlobalParamsPropagation', () => {
  const FIXED_NOW = 1_000_000;

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('schedules a single consolidated task with deduplicated spaces', async () => {
    const ensureScheduled = jest.fn().mockResolvedValue(undefined);
    const server = { pluginsStart: { taskManager: { ensureScheduled } } } as any;
    const spaces = ['space-a', 'space-b', 'space-a'];

    await asyncGlobalParamsPropagation({ server, paramsSpacesToSync: spaces });

    expect(ensureScheduled).toHaveBeenCalledTimes(1);

    const expectedRunAt = new Date(FIXED_NOW + 3 * 1000).getTime();
    const scheduled = ensureScheduled.mock.calls[0][0];
    expect(scheduled.taskType).toBe('Synthetics:Sync-Global-Params-Private-Locations');
    expect(scheduled.params).toEqual({});
    expect(scheduled.state).toEqual({
      paramsSpacesToSync: ['space-a', 'space-b'],
      paramsSpaceToSync: ALL_SPACES_ID,
    });
    expect(scheduled.id).toMatch(/^Synthetics:Sync-Global-Params-Private-Locations:/);
    expect(scheduled.runAt).toBeInstanceOf(Date);
    expect(Math.abs(scheduled.runAt.getTime() - expectedRunAt)).toBeLessThan(50);
  });

  test('sets legacy paramsSpaceToSync to the single space for rolling-upgrade compatibility', async () => {
    const ensureScheduled = jest.fn().mockResolvedValue(undefined);
    const server = { pluginsStart: { taskManager: { ensureScheduled } } } as any;

    await asyncGlobalParamsPropagation({ server, paramsSpacesToSync: ['space-a'] });

    expect(ensureScheduled).toHaveBeenCalledTimes(1);
    expect(ensureScheduled.mock.calls[0][0].state).toEqual({
      paramsSpacesToSync: ['space-a'],
      paramsSpaceToSync: 'space-a',
    });
  });

  test('when ALL_SPACES_ID present only schedules for ALL_SPACES_ID', async () => {
    const ensureScheduled = jest.fn().mockResolvedValue(undefined);
    const server = { pluginsStart: { taskManager: { ensureScheduled } } } as any;
    const spaces = [ALL_SPACES_ID, 'other-space'];

    await asyncGlobalParamsPropagation({ server, paramsSpacesToSync: spaces });

    expect(ensureScheduled).toHaveBeenCalledTimes(1);
    const scheduled = ensureScheduled.mock.calls[0][0];
    expect(scheduled.state).toEqual({
      paramsSpacesToSync: [ALL_SPACES_ID],
      paramsSpaceToSync: ALL_SPACES_ID,
    });
    expect(scheduled.taskType).toBe('Synthetics:Sync-Global-Params-Private-Locations');
  });

  test('does not schedule a task when paramsSpacesToSync is empty', async () => {
    const ensureScheduled = jest.fn().mockResolvedValue(undefined);
    const server = { pluginsStart: { taskManager: { ensureScheduled } } } as any;

    await asyncGlobalParamsPropagation({ server, paramsSpacesToSync: [] });

    expect(ensureScheduled).not.toHaveBeenCalled();
  });
});

describe('SyncGlobalParamsPrivateLocationsTask.runTask', () => {
  const buildTask = ({ editMonitors }: { editMonitors: jest.Mock }) => {
    const serverSetup = {
      coreStart: { savedObjects: { createInternalRepository: jest.fn().mockReturnValue({}) } },
      encryptedSavedObjects: {},
      fleet: { runWithCache: (fn: () => Promise<unknown>) => fn() },
      logger: { error: jest.fn(), debug: jest.fn() },
    } as any;
    const task = new SyncGlobalParamsPrivateLocationsTask(
      serverSetup,
      {} as any,
      {
        privateLocationAPI: { editMonitors },
      } as any
    );

    jest
      .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
      .mockResolvedValue([{ id: 'pl-1' }] as any);
    jest.spyOn(task.deployPackagePolicies, 'getAllMonitorConfigs').mockResolvedValue({
      configsBySpaces: { space1: [{ config: { id: 'm1' }, globalParams: {} }] },
      monitorSpaceIds: new Set(['space1']),
      maintenanceWindows: [],
    } as any);
    jest
      .spyOn(task.deployPackagePolicies, 'parseLocations')
      .mockReturnValue({ privateLocations: [{ id: 'pl-1' }], publicLocations: [] } as any);

    return { task, serverSetup };
  };

  const taskInstance = { state: { paramsSpaceToSync: 'space1' } } as any;

  test('does not fail the task when some package policies could not be created', async () => {
    const editMonitors = jest
      .fn()
      .mockResolvedValue({ failedUpdates: [], failedCreates: [{ packagePolicy: { id: 'p1' } }] });
    const { task, serverSetup } = buildTask({ editMonitors });

    // a single broken monitor must not make the whole space's param propagation
    // fail and re-run; the deploy layer logs it instead
    await expect(task.runTask({ taskInstance })).resolves.toBeUndefined();
    expect(serverSetup.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to create policies during sync')
    );
  });

  test('still fails the task when the sync itself throws', async () => {
    const editMonitors = jest.fn().mockRejectedValue(new Error('boom'));
    const { task } = buildTask({ editMonitors });

    const result = await task.runTask({ taskInstance });

    expect(result?.error).toBeDefined();
  });

  test('syncs multiple spaces from paramsSpacesToSync in a single pass', async () => {
    const editMonitors = jest.fn().mockResolvedValue({ failedUpdates: [], failedCreates: [] });
    const { task } = buildTask({ editMonitors });
    const syncSpy = jest
      .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
      .mockResolvedValue({ failedCreatesBySpace: [] });

    await task.runTask({
      taskInstance: {
        state: {
          paramsSpacesToSync: ['default', 'space1'],
          modifiedParamKeys: ['shared_secret'],
        },
      } as any,
    });

    expect(syncSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceIdsToSync: ['default', 'space1'],
        modifiedParamKeys: ['shared_secret'],
      })
    );
  });
});
