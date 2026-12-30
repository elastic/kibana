/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CustomTaskInstance, SyncTaskRunResult } from './sync_private_locations_monitors_task';
import {
  SyncPrivateLocationMonitorsTask,
  runSynPrivateLocationMonitorsTaskSoon,
  runTaskPerPrivateLocation,
  runTasksForPrivateLocations,
  DEFAULT_TASK_SCHEDULE,
  FAILED_RUN_RETRY_DELAY_MS,
  MAX_FAILED_RUN_RETRIES,
} from './sync_private_locations_monitors_task';
import { bumpAgentPolicyRevision } from '../synthetics_service/private_location/package_policy_service';
import type { SyntheticsServerSetup } from '../types';
import type { SyntheticsMonitorClient } from '../synthetics_service/synthetics_monitor/synthetics_monitor_client';
import * as getPrivateLocationsModule from '../synthetics_service/get_private_locations';
import { coreMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import type { CoreStart } from '@kbn/core-lifecycle-server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import { mockEncryptedSO } from '../synthetics_service/utils/mocks';
import { createFleetStartContractMock } from '@kbn/fleet-plugin/server/mocks';

jest.mock('../synthetics_service/private_location/package_policy_service', () => ({
  ...jest.requireActual('../synthetics_service/private_location/package_policy_service'),
  bumpAgentPolicyRevision: jest.fn().mockResolvedValue(undefined),
}));

const mockTaskManagerStart = taskManagerMock.createStart();
const mockTaskManager = taskManagerMock.createSetup();
const mockSoClient = {
  ...savedObjectsRepositoryMock.create(),
  createInternalRepository: jest.fn(),
};

const mockEncryptedSoClient = mockEncryptedSO();

const mockSyntheticsMonitorClient = {
  privateLocationAPI: {
    editMonitors: jest.fn().mockResolvedValue({ failedUpdates: [], failedCreates: [] }),
  },
  getSyntheticsParams: jest.fn(),
  getMaintenanceWindows: jest.fn(),
};
const mockLogger = loggerMock.create();

const mockFleet = createFleetStartContractMock();

const mockServerSetup: jest.Mocked<SyntheticsServerSetup> = {
  coreStart: coreMock.createStart() as CoreStart,
  pluginsStart: {
    taskManager: mockTaskManagerStart,
    fleet: mockFleet,
  } as any,
  encryptedSavedObjects: mockEncryptedSoClient as any,
  logger: mockLogger,
  fleet: mockFleet,
} as any;

const getMockTaskInstance = (state: Record<string, any> = {}): CustomTaskInstance => {
  return {
    id: 'test-task',
    taskType: 'Test:Task',
    startedAt: new Date(),
    scheduledAt: new Date(),
    status: TaskStatus.Running,
    runAt: new Date(),
    attempts: 1,
    ownerId: 'test-owner',
    retryAt: null,
    state: {
      lastStartedAt: '2023-01-01T12:00:00.000Z',
      lastTotalParams: 1,
      lastTotalMWs: 1,
      attempts: 1,
      ...state,
    },
    params: {},
  };
};

const scheduleOf = (result: SyncTaskRunResult) => {
  if ('schedule' in result) {
    return result.schedule;
  }
};
const runAtOf = (result: SyncTaskRunResult) => {
  if ('runAt' in result) {
    return result.runAt;
  }
};

describe('SyncPrivateLocationMonitorsTask', () => {
  let task: SyncPrivateLocationMonitorsTask;

  beforeEach(() => {
    jest.clearAllMocks();
    mockTaskManagerStart.fetch.mockResolvedValue({ docs: [], versionMap: new Map() });
    mockTaskManagerStart.bulkGet.mockResolvedValue([]);
    mockTaskManagerStart.bulkRemove.mockResolvedValue({ saved_objects: [] } as any);
    task = new SyncPrivateLocationMonitorsTask(
      mockServerSetup as any,
      mockSyntheticsMonitorClient as unknown as SyntheticsMonitorClient
    );
    mockSoClient.createInternalRepository.mockReturnValue(mockSoClient as any);
    // The mock task state starts in 2023, so time zone offsets have changed since then.
    jest
      .spyOn(task.deployPackagePolicies, 'syncCronMonitorsAfterOffsetChange')
      .mockResolvedValue({ failedMonitorIds: [] });
  });

  describe('constructor', () => {
    it('should register task definitions correctly', () => {
      task.registerTaskDefinition(mockTaskManager as any);
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalledWith({
        'Synthetics:Sync-Private-Location-Monitors': expect.objectContaining({
          title: 'Synthetics Sync Private Location Monitors Task',
          description:
            'This task syncs private location monitor package policies, handling maintenance window and DST changes.',
          timeout: '10m',
          maxAttempts: 2,
          createTaskRunner: expect.any(Function),
        }),
      });
    });
  });

  describe('start', () => {
    it('always schedules the safety-net interval', async () => {
      mockTaskManagerStart.get.mockResolvedValue({
        schedule: { interval: DEFAULT_TASK_SCHEDULE },
      } as any);

      await task.start();

      expect(mockTaskManagerStart.get).toHaveBeenCalledWith(
        'Synthetics:Sync-Private-Location-Monitors-single-instance'
      );
      expect(mockTaskManagerStart.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ schedule: { interval: DEFAULT_TASK_SCHEDULE } })
      );
      expect(mockTaskManagerStart.runSoon).not.toHaveBeenCalled();
    });

    it('schedules DEFAULT_TASK_SCHEDULE when the task does not exist yet', async () => {
      mockTaskManagerStart.get.mockRejectedValue({ statusCode: 404 });

      await task.start();

      expect(mockTaskManagerStart.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ schedule: { interval: DEFAULT_TASK_SCHEDULE } })
      );
      expect(mockTaskManagerStart.runSoon).not.toHaveBeenCalled();
    });

    it('overwrites a leftover 5m interval and runs the task soon', async () => {
      mockTaskManagerStart.get.mockResolvedValue({ schedule: { interval: '5m' } } as any);
      mockTaskManagerStart.runSoon.mockResolvedValue({} as any);

      await task.start();

      expect(mockTaskManagerStart.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ schedule: { interval: DEFAULT_TASK_SCHEDULE } })
      );
      expect(mockTaskManagerStart.runSoon).toHaveBeenCalledWith(
        'Synthetics:Sync-Private-Location-Monitors-single-instance'
      );
    });
  });

  describe('runTask', () => {
    it('should skip sync if no data has changed', async () => {
      const taskInstance = getMockTaskInstance();
      jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
        hasMWsChanged: false,
      } as any);
      // fetchMonitorMwsIds is used in the implementation now
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);

      const result = await task.runTask({ taskInstance });

      expect(task.hasMWsChanged).toHaveBeenCalled();
      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('No data has changed since')
      );
      expect(mockSyntheticsMonitorClient.privateLocationAPI.editMonitors).not.toHaveBeenCalled();
      expect(result.error).toBeUndefined();
      expect(result.state).toEqual({
        disableAutoSync: false,
        lastStartedAt: expect.anything(),
        lastSuccessfulSyncAt: expect.anything(),
        cronSchedulesSyncedAt: result.state.lastStartedAt,
      });
    });

    it('should run sync if data has changed', async () => {
      const taskInstance = getMockTaskInstance();
      jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
        hasMWsChanged: true,
        updatedMWs: [],
        missingMWIds: [],
      } as any);
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      jest
        .spyOn(task.deployPackagePolicies, 'syncPackagePoliciesForMws')
        .mockResolvedValue(undefined);

      const result = await task.runTask({ taskInstance });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Syncing private location monitors because data has changed')
      );
      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Sync of private location monitors succeeded')
      );
      expect(task.deployPackagePolicies.syncPackagePoliciesForMws).toHaveBeenCalled();
      expect(result.error).toBeUndefined();
      expect(result.state).toEqual({
        disableAutoSync: false,
        lastStartedAt: expect.anything(),
        lastSuccessfulSyncAt: expect.anything(),
        cronSchedulesSyncedAt: result.state.lastStartedAt,
      });
    });

    it('should handle errors during the run', async () => {
      const taskInstance = getMockTaskInstance();
      const error = new Error('Sync failed');
      // fetchMonitorMwsIds is called before hasMWsChanged in runTask
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(task, 'hasMWsChanged').mockRejectedValue(error);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);

      const result = await task.runTask({ taskInstance });

      expect(mockLogger.error).toHaveBeenCalledWith(
        `Sync of private location monitors failed: ${error.message}`
      );
      expect(result.error).toBe(error);
      expect(result.state).toEqual({
        disableAutoSync: false,
        lastStartedAt: expect.anything(),
        lastSyncedMwUpdatedAt: expect.any(String),
        cronSchedulesSyncedAt: result.state.lastStartedAt,
        failedRunCount: 1,
      });
    });

    it('retries a failed run in 5m and keeps the previous MW watermark', async () => {
      const initialLastStartedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const taskInstance = {
        ...getMockTaskInstance({
          lastStartedAt: initialLastStartedAt,
          lastSyncedMwUpdatedAt: '2024-01-01T00:00:00.000Z',
        }),
        startedAt: new Date(),
      };
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(task, 'hasMWsChanged').mockRejectedValue(new Error('Sync failed'));
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);

      const before = Date.now();
      const result = await task.runTask({ taskInstance });

      expect(result.state.lastSyncedMwUpdatedAt).toBe('2024-01-01T00:00:00.000Z');
      expect(result.state.failedRunCount).toBe(1);
      expect(scheduleOf(result)).toBeUndefined();
      expect(runAtOf(result)?.getTime()).toBeGreaterThanOrEqual(before + FAILED_RUN_RETRY_DELAY_MS);
    });

    it('stops retrying once the retry budget is spent and falls back to the safety net', async () => {
      const previousLastStartedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const taskInstance = {
        ...getMockTaskInstance({
          failedRunCount: MAX_FAILED_RUN_RETRIES,
          lastStartedAt: previousLastStartedAt,
          lastSyncedMwUpdatedAt: '2024-01-01T00:00:00.000Z',
        }),
        startedAt: new Date(),
      };
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(task, 'hasMWsChanged').mockRejectedValue(new Error('Sync failed'));
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);

      const result = await task.runTask({ taskInstance });

      expect(scheduleOf(result)).toEqual({ interval: DEFAULT_TASK_SCHEDULE });
      expect(runAtOf(result)).toBeUndefined();
      expect(result.state.failedRunCount).toBeUndefined();
      // the safety-net run must still see the edits the failed runs missed
      expect(result.state.lastSyncedMwUpdatedAt).toBe('2024-01-01T00:00:00.000Z');
    });

    describe('lookback window', () => {
      const previousWatermark = '2024-01-01T00:00:00.000Z';

      const runWithLastStartedAt = async (lastStartedAt: string) => {
        const hasMWsChangedSpy = jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
          hasMWsChanged: false,
          updatedMWs: [],
          missingMWIds: [],
          maintenanceWindows: [],
          latestMwUpdatedAt: undefined,
        });
        jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
        jest.spyOn(task, 'haveMWsUpdatedSince').mockResolvedValue(false);
        jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
          {
            id: 'pl-1',
            label: 'Private Location 1',
            isServiceManaged: false,
            agentPolicyId: 'policy-1',
          },
        ]);

        await task.runTask({
          taskInstance: getMockTaskInstance({
            lastStartedAt,
            lastSyncedMwUpdatedAt: previousWatermark,
          }),
        });

        return hasMWsChangedSpy.mock.calls[0][0].changedSince;
      };

      it('keeps the previous MW watermark after an outage shorter than the lookback', async () => {
        const previousRun = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

        expect(await runWithLastStartedAt(previousRun)).toBe(previousWatermark);
      });

      it('falls back to a 10 minute lookback after a long outage', async () => {
        const before = Date.now();
        const lookback = await runWithLastStartedAt(
          new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString()
        );

        expect(new Date(lookback).getTime()).toBeGreaterThanOrEqual(before - 10 * 60 * 1000);
      });
    });

    // A window's `updatedAt` is stamped before its document is written, so a run can
    // read the pre-edit document. The watermark must stay behind that edit.
    it('still deploys an edit the previous run read too early', async () => {
      const privateLocation = {
        id: 'pl-1',
        label: 'Private Location 1',
        isServiceManaged: false,
        agentPolicyId: 'policy-1',
      };
      const beforeEdit = [{ id: 'mw-1', updatedAt: '2024-06-01T09:00:00.000Z' }];
      const afterEdit = [{ id: 'mw-1', updatedAt: '2024-06-01T09:59:59.000Z' }];

      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockResolvedValue([privateLocation]);
      const syncSpy = jest
        .spyOn(task.deployPackagePolicies, 'syncPackagePoliciesForMws')
        .mockResolvedValue(undefined);
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockResolvedValueOnce(beforeEdit)
        .mockResolvedValue(afterEdit);

      const collidingRun = await task.runTask({
        taskInstance: {
          ...getMockTaskInstance({
            lastStartedAt: new Date().toISOString(),
            lastSyncedMwUpdatedAt: beforeEdit[0].updatedAt,
          }),
          startedAt: new Date(),
        },
      });

      expect(syncSpy).not.toHaveBeenCalled();
      expect(collidingRun.state.lastSyncedMwUpdatedAt).toBe(beforeEdit[0].updatedAt);
      // the edit became readable while the run was finishing
      expect(runAtOf(collidingRun)).toBeInstanceOf(Date);

      const nextRun = await task.runTask({
        taskInstance: {
          ...getMockTaskInstance(collidingRun.state),
          startedAt: new Date(),
        },
      });

      expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ updatedMWs: afterEdit }));
      expect(nextRun.state.lastSyncedMwUpdatedAt).toBe(afterEdit[0].updatedAt);
      expect(runAtOf(nextRun)).toBeUndefined();
    });

    it('falls back to lastStartedAt for legacy task state without a watermark', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-06-01T10:00:00.000Z'));
      try {
        const privateLocation = {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        };
        const editedMw = [{ id: 'mw-1', updatedAt: '2024-06-01T09:30:00.000Z' }];

        jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
        jest
          .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
          .mockResolvedValue([privateLocation]);
        const syncSpy = jest
          .spyOn(task.deployPackagePolicies, 'syncPackagePoliciesForMws')
          .mockResolvedValue(undefined);
        mockSyntheticsMonitorClient.getMaintenanceWindows = jest.fn().mockResolvedValue(editedMw);

        const result = await task.runTask({
          taskInstance: {
            ...getMockTaskInstance({ lastStartedAt: '2024-06-01T09:00:00.000Z' }),
            startedAt: new Date(),
          },
        });

        expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ updatedMWs: editedMw }));
        expect(result.state.lastSyncedMwUpdatedAt).toBe(editedMw[0].updatedAt);
      } finally {
        jest.useRealTimers();
      }
    });

    it('retains the bootstrap lookback boundary across a failed run and its 5m retry', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-06-01T10:00:00.000Z'));
      try {
        const privateLocation = {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        };
        const editedMw = [{ id: 'mw-1', updatedAt: '2024-06-01T09:51:00.000Z' }];

        jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
        jest
          .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
          .mockResolvedValue([privateLocation]);
        const syncSpy = jest
          .spyOn(task.deployPackagePolicies, 'syncPackagePoliciesForMws')
          .mockRejectedValueOnce(new Error('transient deploy failure'))
          .mockResolvedValueOnce(undefined);
        mockSyntheticsMonitorClient.getMaintenanceWindows = jest.fn().mockResolvedValue(editedMw);

        const failedRun = await task.runTask({
          taskInstance: {
            ...getMockTaskInstance({ lastStartedAt: undefined }),
            startedAt: new Date(),
          },
        });

        expect(failedRun.error).toBeDefined();
        expect(failedRun.state.lastSyncedMwUpdatedAt).toBe('2024-06-01T09:50:00.000Z');
        expect(runAtOf(failedRun)).toEqual(new Date('2024-06-01T10:05:00.000Z'));

        jest.setSystemTime(new Date('2024-06-01T10:05:00.000Z'));

        const retryRun = await task.runTask({
          taskInstance: {
            ...getMockTaskInstance(failedRun.state),
            startedAt: new Date(),
          },
        });

        expect(retryRun.error).toBeUndefined();
        expect(syncSpy).toHaveBeenCalledTimes(2);
        expect(syncSpy).toHaveBeenLastCalledWith(expect.objectContaining({ updatedMWs: editedMw }));
        expect(retryRun.state.lastSyncedMwUpdatedAt).toBe(editedMw[0].updatedAt);
      } finally {
        jest.useRealTimers();
      }
    });

    describe('lastSuccessfulSyncAt', () => {
      const previousSuccess = '2024-05-01T00:00:00.000Z';
      const startedAt = new Date('2024-06-01T10:00:00.000Z');
      const privateLocation = {
        id: 'pl-1',
        label: 'Private Location 1',
        isServiceManaged: false,
        agentPolicyId: 'policy-1',
      };

      const getInstance = (state: Record<string, unknown> = {}) => ({
        ...getMockTaskInstance({ lastSuccessfulSyncAt: previousSuccess, ...state }),
        startedAt,
      });

      it('records this run start when the run completes', async () => {
        jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
        jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
          hasMWsChanged: false,
          updatedMWs: [],
          missingMWIds: [],
          maintenanceWindows: [],
          latestMwUpdatedAt: undefined,
        });
        jest.spyOn(task, 'haveMWsUpdatedSince').mockResolvedValue(false);
        jest
          .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
          .mockResolvedValue([privateLocation]);

        const result = await task.runTask({ taskInstance: getInstance() });

        expect(result.state.lastSuccessfulSyncAt).toBe(startedAt.toISOString());
      });

      it('records this run start when there is nothing to sync', async () => {
        jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([]);

        const result = await task.runTask({ taskInstance: getInstance() });

        expect(result.state.lastSuccessfulSyncAt).toBe(startedAt.toISOString());
      });

      it('keeps the previous value when the run fails', async () => {
        jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
        jest.spyOn(task, 'hasMWsChanged').mockRejectedValue(new Error('Sync failed'));
        jest
          .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
          .mockResolvedValue([privateLocation]);

        const result = await task.runTask({ taskInstance: getInstance() });

        expect(result.state.lastSuccessfulSyncAt).toBe(previousSuccess);
      });

      it('keeps the previous value once the retry budget is spent', async () => {
        jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
        jest.spyOn(task, 'hasMWsChanged').mockRejectedValue(new Error('Sync failed'));
        jest
          .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
          .mockResolvedValue([privateLocation]);

        const result = await task.runTask({
          taskInstance: getInstance({ failedRunCount: MAX_FAILED_RUN_RETRIES }),
        });

        expect(result.state.lastSuccessfulSyncAt).toBe(previousSuccess);
      });

      it('keeps the previous value while auto sync is disabled', async () => {
        jest
          .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
          .mockResolvedValue([privateLocation]);

        const result = await task.runTask({
          taskInstance: getInstance({ disableAutoSync: true }),
        });

        expect(result.state.lastSuccessfulSyncAt).toBe(previousSuccess);
      });
    });

    describe('cron monitors after a UTC offset change', () => {
      const runFrom = (
        cronSchedulesSyncedAt: string,
        startedAt: string,
        state = {},
        monitorMwsIds: string[] = []
      ) => {
        jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(monitorMwsIds);
        jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
          {
            id: 'pl-1',
            label: 'Private Location 1',
            isServiceManaged: false,
            agentPolicyId: 'policy-1',
          },
        ]);
        return task.runTask({
          taskInstance: {
            ...getMockTaskInstance({ lastStartedAt: startedAt, cronSchedulesSyncedAt, ...state }),
            startedAt: new Date(startedAt),
          },
        });
      };

      it('deploys cron monitors again when a DST change happened since the last sync', async () => {
        // US clocks moved forward on 2026-03-08.
        const result = await runFrom('2026-03-07T12:00:00.000Z', '2026-03-08T12:00:00.000Z');

        expect(task.deployPackagePolicies.syncCronMonitorsAfterOffsetChange).toHaveBeenCalledWith(
          expect.objectContaining({
            fromMs: Date.parse('2026-03-07T12:00:00.000Z'),
            toMs: Date.parse('2026-03-08T12:00:00.000Z'),
          })
        );
        expect(result.state.cronSchedulesSyncedAt).toBe('2026-03-08T12:00:00.000Z');
      });

      it('does not look at monitors when no UTC offset changed', async () => {
        const result = await runFrom('2026-06-10T10:00:00.000Z', '2026-06-10T11:00:00.000Z');

        expect(task.deployPackagePolicies.syncCronMonitorsAfterOffsetChange).not.toHaveBeenCalled();
        expect(result.state.cronSchedulesSyncedAt).toBe('2026-06-10T11:00:00.000Z');
      });

      it('keeps the previous sync time when deploying throws, and still syncs maintenance windows', async () => {
        jest
          .spyOn(task.deployPackagePolicies, 'syncCronMonitorsAfterOffsetChange')
          .mockRejectedValue(new Error('Fleet unavailable'));

        const result = await runFrom('2026-03-07T12:00:00.000Z', '2026-03-08T12:00:00.000Z');

        expect(result.error).toBeUndefined();
        expect(task.fetchMonitorMwsIds).toHaveBeenCalled();
        expect(mockLogger.error).toHaveBeenCalledWith(
          'Sync of cron monitors after a UTC offset change failed: Fleet unavailable'
        );
        expect(result.state.cronSchedulesSyncedAt).toBe('2026-03-07T12:00:00.000Z');
      });

      it('advances the sync time and keeps only the monitors that were not deployed', async () => {
        jest
          .spyOn(task.deployPackagePolicies, 'syncCronMonitorsAfterOffsetChange')
          .mockResolvedValue({ failedMonitorIds: ['m1'] });

        const result = await runFrom('2026-03-07T12:00:00.000Z', '2026-03-08T12:00:00.000Z');

        expect(result.error).toBeUndefined();
        expect(result.state.cronSchedulesSyncedAt).toBe('2026-03-08T12:00:00.000Z');
        expect(result.state.failedCronMonitorIds).toEqual(['m1']);
      });

      it('retries the monitors that failed before when no UTC offset changed', async () => {
        const result = await runFrom('2026-06-10T10:00:00.000Z', '2026-06-10T11:00:00.000Z', {
          failedCronMonitorIds: ['m1'],
        });

        expect(task.deployPackagePolicies.syncCronMonitorsAfterOffsetChange).toHaveBeenCalledWith(
          expect.objectContaining({ retryMonitorIds: ['m1'] })
        );
        expect(result.state.cronSchedulesSyncedAt).toBe('2026-06-10T11:00:00.000Z');
        expect(result.state.failedCronMonitorIds).toBeUndefined();
      });

      it('drops monitors a retry deployed, even when the maintenance window sync fails after it', async () => {
        jest.spyOn(task, 'hasMWsChanged').mockRejectedValue(new Error('MW sync failed'));

        const result = await runFrom(
          '2026-06-10T10:00:00.000Z',
          '2026-06-10T11:00:00.000Z',
          { failedCronMonitorIds: ['m1'] },
          ['mw-1']
        );

        expect(result.error).toEqual(new Error('MW sync failed'));
        expect(result.state.failedCronMonitorIds).toBeUndefined();
      });

      it('keeps the cron result when the maintenance window sync fails after it', async () => {
        jest
          .spyOn(task.deployPackagePolicies, 'syncCronMonitorsAfterOffsetChange')
          .mockResolvedValue({ failedMonitorIds: ['m1'] });
        jest.spyOn(task, 'hasMWsChanged').mockRejectedValue(new Error('MW sync failed'));

        const result = await runFrom('2026-03-07T12:00:00.000Z', '2026-03-08T12:00:00.000Z', {}, [
          'mw-1',
        ]);

        expect(result.error).toEqual(new Error('MW sync failed'));
        expect(result.state.cronSchedulesSyncedAt).toBe('2026-03-08T12:00:00.000Z');
        expect(result.state.failedCronMonitorIds).toEqual(['m1']);
      });

      it('does not deploy while auto sync is disabled, and keeps the previous sync time', async () => {
        const result = await runFrom('2026-03-07T12:00:00.000Z', '2026-03-08T12:00:00.000Z', {
          disableAutoSync: true,
        });

        expect(task.deployPackagePolicies.syncCronMonitorsAfterOffsetChange).not.toHaveBeenCalled();
        expect(result.state.cronSchedulesSyncedAt).toBe('2026-03-07T12:00:00.000Z');
      });
    });

    it('should update lastStartedAt to the current startedAt value', async () => {
      const initialLastStartedAt = '2023-01-01T12:00:00.000Z';
      const startedAt = new Date('2024-06-01T10:00:00.000Z');
      const taskInstance = {
        ...getMockTaskInstance({ lastStartedAt: initialLastStartedAt }),
        startedAt,
      };
      jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
        hasMWsChanged: false,
      } as any);
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);

      const result = await task.runTask({ taskInstance });

      expect(result.state.lastStartedAt).toBe(startedAt.toISOString());
      expect(scheduleOf(result)).toEqual({ interval: DEFAULT_TASK_SCHEDULE });
      expect(runAtOf(result)).toBeUndefined();
    });

    it('schedules an immediate follow-up when an MW is updated after this run started', async () => {
      const startedAt = new Date('2024-06-01T10:00:00.000Z');
      const taskInstance = {
        ...getMockTaskInstance(),
        startedAt,
      };
      jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
        hasMWsChanged: false,
      } as any);
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockResolvedValue([{ id: 'mw-1', updatedAt: '2024-06-01T10:00:05.000Z' }]);

      const result = await task.runTask({ taskInstance });

      expect(result.error).toBeUndefined();
      expect(runAtOf(result)).toBeInstanceOf(Date);
      expect(scheduleOf(result)).toBeUndefined();
      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('scheduling an immediate follow-up')
      );
    });

    it('does not follow up when only an unrelated MW was updated during this run', async () => {
      const startedAt = new Date('2024-06-01T10:00:00.000Z');
      const taskInstance = {
        ...getMockTaskInstance(),
        startedAt,
      };
      jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
        hasMWsChanged: false,
      } as any);
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockResolvedValue([{ id: 'alerting-mw', updatedAt: '2024-06-01T10:00:05.000Z' }]);

      const result = await task.runTask({ taskInstance });

      expect(scheduleOf(result)).toEqual({ interval: DEFAULT_TASK_SCHEDULE });
      expect(runAtOf(result)).toBeUndefined();
    });

    it('does not follow up when MW updatedAt is not after this run started', async () => {
      const startedAt = new Date('2024-06-01T10:00:00.000Z');
      const taskInstance = {
        ...getMockTaskInstance(),
        startedAt,
      };
      jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({
        hasMWsChanged: true,
        updatedMWs: [],
        missingMWIds: ['gone-mw'],
      } as any);
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['gone-mw']);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      jest
        .spyOn(task.deployPackagePolicies, 'syncPackagePoliciesForMws')
        .mockResolvedValue(undefined);
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest.fn().mockResolvedValue([]);

      const result = await task.runTask({ taskInstance });

      expect(scheduleOf(result)).toEqual({ interval: DEFAULT_TASK_SCHEDULE });
      expect(runAtOf(result)).toBeUndefined();
    });

    it('should sync only for provided privateLocationId and clear it from state', async () => {
      const taskInstance = getMockTaskInstance({ privateLocationId: 'pl-1' });
      // Ensure the server's savedObjects.createInternalRepository returns an object for the call
      (mockServerSetup.coreStart.savedObjects as any).createInternalRepository = jest
        .fn()
        .mockReturnValue(mockSoClient as any);

      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);

      const syncSpy = jest
        .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
        .mockResolvedValue({ failedCreatesBySpace: [] });

      const result = await task.runTask({ taskInstance });

      expect(syncSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          allPrivateLocations: expect.any(Array),
          encryptedSavedObjects: mockEncryptedSoClient,
          privateLocationId: 'pl-1',
          soClient: expect.any(Object),
        })
      );

      expect(result.state).toEqual({
        ...taskInstance.state,
        privateLocationId: undefined,
      });
      expect(scheduleOf(result)).toBeUndefined();
    });

    it('keeps the location in state when a per-location sync fails so a retry re-runs it', async () => {
      const taskInstance = getMockTaskInstance({
        privateLocationId: 'pl-1',
        previousAgentPolicyId: 'policy-old',
      });
      (mockServerSetup.coreStart.savedObjects as any).createInternalRepository = jest
        .fn()
        .mockReturnValue(mockSoClient as any);

      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      jest
        .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
        .mockRejectedValue(new Error('create failed'));

      const result = await task.runTask({ taskInstance });

      expect(result.error).toBeDefined();
      // a schedule here would convert this one-shot task into a recurring one
      expect(scheduleOf(result)).toBeUndefined();
      // a retry with the location cleared would run the maintenance-window sync instead
      expect(result.state.privateLocationId).toBe('pl-1');
      expect(result.state.previousAgentPolicyId).toBe('policy-old');
    });

    it('keeps the location in state and returns no schedule when loading locations fails', async () => {
      const taskInstance = getMockTaskInstance({ privateLocationId: 'pl-1' });
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockRejectedValue(new Error('so down'));

      const result = await task.runTask({ taskInstance });

      expect(result.error).toBeDefined();
      // a schedule here would convert this one-shot task into a recurring one
      expect(scheduleOf(result)).toBeUndefined();
      expect(result.state.privateLocationId).toBe('pl-1');
    });

    it('keeps the location in state when the sync reports failed creates', async () => {
      const taskInstance = getMockTaskInstance({ privateLocationId: 'pl-1' });
      (mockServerSetup.coreStart.savedObjects as any).createInternalRepository = jest
        .fn()
        .mockReturnValue(mockSoClient as any);
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockResolvedValue([
          { id: 'pl-1', label: 'L', isServiceManaged: false, agentPolicyId: 'policy-1' },
        ]);
      jest.spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies').mockResolvedValue({
        failedCreatesBySpace: [{ spaceId: 'default', count: 1 }],
      });

      const result = await task.runTask({ taskInstance });

      expect(result.error).toBeDefined();
      expect(result.state.privateLocationId).toBe('pl-1');
    });

    describe('previous agent policy', () => {
      const setupPerLocationRun = (state: Record<string, unknown>) => {
        (mockServerSetup.coreStart.savedObjects as any).createInternalRepository = jest
          .fn()
          .mockReturnValue(mockSoClient as any);
        jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
          {
            id: 'pl-1',
            label: 'Private Location 1',
            isServiceManaged: false,
            agentPolicyId: 'policy-new',
          },
        ]);
        return getMockTaskInstance({ privateLocationId: 'pl-1', ...state });
      };

      it('bumps the previous agent policy after the sync and clears it from state', async () => {
        const taskInstance = setupPerLocationRun({ previousAgentPolicyId: 'policy-old' });
        const syncSpy = jest
          .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
          .mockResolvedValue({ failedCreatesBySpace: [] });

        const result = await task.runTask({ taskInstance });

        expect(bumpAgentPolicyRevision).toHaveBeenCalledWith(mockServerSetup, 'policy-old');
        expect(syncSpy.mock.invocationCallOrder[0]).toBeLessThan(
          (bumpAgentPolicyRevision as jest.Mock).mock.invocationCallOrder[0]
        );
        expect(result.state.previousAgentPolicyId).toBeUndefined();
      });

      it('still bumps the previous agent policy when some policies failed to move', async () => {
        const taskInstance = setupPerLocationRun({ previousAgentPolicyId: 'policy-old' });
        jest.spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies').mockResolvedValue({
          failedCreatesBySpace: [{ spaceId: 'default', count: 1 }],
        });

        const result = await task.runTask({ taskInstance });

        expect(result.error).toBeDefined();
        expect(bumpAgentPolicyRevision).toHaveBeenCalledWith(mockServerSetup, 'policy-old');
      });

      it('does not bump any agent policy when none was moved away from', async () => {
        const taskInstance = setupPerLocationRun({});
        jest
          .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
          .mockResolvedValue({ failedCreatesBySpace: [] });

        await task.runTask({ taskInstance });

        expect(bumpAgentPolicyRevision).not.toHaveBeenCalled();
      });

      it('does not fail the run when the bump itself fails', async () => {
        const taskInstance = setupPerLocationRun({ previousAgentPolicyId: 'policy-old' });
        jest
          .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
          .mockResolvedValue({ failedCreatesBySpace: [] });
        (bumpAgentPolicyRevision as jest.Mock).mockRejectedValueOnce(new Error('fleet down'));

        const result = await task.runTask({ taskInstance });

        expect(result.error).toBeUndefined();
        expect(mockLogger.error).toHaveBeenCalledWith(expect.stringContaining('policy-old'));
      });
    });

    it('should skip MW sync when there are no private locations', async () => {
      const taskInstance = getMockTaskInstance();
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([]);

      const result = await task.runTask({ taskInstance });

      expect(result.error).toBeUndefined();
      expect(mockTaskManagerStart.schedule).not.toHaveBeenCalled();
    });

    it('should fail the per-location run when the sync reports failed creates', async () => {
      const taskInstance = getMockTaskInstance({ privateLocationId: 'pl-1' });
      (mockServerSetup.coreStart.savedObjects as any).createInternalRepository = jest
        .fn()
        .mockReturnValue(mockSoClient as any);

      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      jest.spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies').mockResolvedValue({
        failedCreatesBySpace: [{ spaceId: 'space1', count: 2 }],
      });

      const result = await task.runTask({ taskInstance });

      // the recreate did not fully succeed, so cleanup must be able to re-attempt it
      expect(result.error).toBeDefined();
      expect(scheduleOf(result)).toBeUndefined();
    });

    it('prunes older duplicate idle tasks for the same location before syncing, keeping newer tasks and agent-policy moves', async () => {
      const startedAt = new Date('2026-12-24T12:00:00.000Z');
      const taskInstance = {
        ...getMockTaskInstance({ privateLocationId: 'pl-1' }),
        id: 'current-task',
        startedAt,
      };
      (mockServerSetup.coreStart.savedObjects as any).createInternalRepository = jest
        .fn()
        .mockReturnValue(mockSoClient as any);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      const syncSpy = jest
        .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
        .mockResolvedValue({ failedCreatesBySpace: [] });

      mockTaskManagerStart.fetch.mockResolvedValue({
        docs: [
          taskManagerMock.createTask({
            id: 'current-task',
            scheduledAt: new Date('2026-12-23T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
          taskManagerMock.createTask({
            id: 'dup-old-1',
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
          taskManagerMock.createTask({
            id: 'dup-old-2',
            scheduledAt: startedAt,
            state: { privateLocationId: 'pl-1' },
          }),
          taskManagerMock.createTask({
            id: 'just-claimed-sibling',
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
          taskManagerMock.createTask({
            id: 'newer-request',
            scheduledAt: new Date('2026-12-24T12:00:01.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
          taskManagerMock.createTask({
            id: 'move-task-keep',
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1', previousAgentPolicyId: 'old-ap' },
          }),
          taskManagerMock.createTask({
            id: 'other-location',
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-2' },
          }),
          taskManagerMock.createTask({
            id: 'singleton-keep',
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { lastStartedAt: '2026-12-20T00:00:00.000Z' },
          }),
        ],
        versionMap: new Map(),
      });
      mockTaskManagerStart.bulkGet.mockResolvedValue([
        {
          tag: 'ok',
          value: taskManagerMock.createTask({
            id: 'current-task',
            status: TaskStatus.Running,
            scheduledAt: new Date('2026-12-23T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
        },
        {
          tag: 'ok',
          value: taskManagerMock.createTask({
            id: 'dup-old-1',
            status: TaskStatus.Idle,
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
        },
        {
          tag: 'ok',
          value: taskManagerMock.createTask({
            id: 'dup-old-2',
            status: TaskStatus.Idle,
            scheduledAt: startedAt,
            state: { privateLocationId: 'pl-1' },
          }),
        },
        {
          tag: 'ok',
          value: taskManagerMock.createTask({
            id: 'just-claimed-sibling',
            status: TaskStatus.Running,
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
        },
        {
          tag: 'ok',
          value: taskManagerMock.createTask({
            id: 'newer-request',
            status: TaskStatus.Idle,
            scheduledAt: new Date('2026-12-24T12:00:01.000Z'),
            state: { privateLocationId: 'pl-1' },
          }),
        },
        {
          tag: 'ok',
          value: taskManagerMock.createTask({
            id: 'move-task-keep',
            status: TaskStatus.Idle,
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-1', previousAgentPolicyId: 'old-ap' },
          }),
        },
        {
          tag: 'ok',
          value: taskManagerMock.createTask({
            id: 'other-location',
            status: TaskStatus.Idle,
            scheduledAt: new Date('2026-12-20T00:00:00.000Z'),
            state: { privateLocationId: 'pl-2' },
          }),
        },
      ]);

      const result = await task.runTask({ taskInstance });

      expect(result.error).toBeUndefined();
      expect(mockTaskManagerStart.bulkGet).toHaveBeenCalledWith([
        'current-task',
        'dup-old-1',
        'dup-old-2',
        'just-claimed-sibling',
        'newer-request',
        'move-task-keep',
        'other-location',
      ]);
      expect(mockTaskManagerStart.bulkRemove).toHaveBeenCalledWith(['dup-old-1', 'dup-old-2']);
      expect(mockTaskManagerStart.bulkRemove.mock.invocationCallOrder[0]).toBeLessThan(
        syncSpy.mock.invocationCallOrder[0]
      );
    });

    it('still syncs if pruning duplicate idle tasks fails', async () => {
      const taskInstance = getMockTaskInstance({ privateLocationId: 'pl-1' });
      (mockServerSetup.coreStart.savedObjects as any).createInternalRepository = jest
        .fn()
        .mockReturnValue(mockSoClient as any);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        {
          id: 'pl-1',
          label: 'Private Location 1',
          isServiceManaged: false,
          agentPolicyId: 'policy-1',
        },
      ]);
      const syncSpy = jest
        .spyOn(task.deployPackagePolicies, 'syncAllPackagePolicies')
        .mockResolvedValue({ failedCreatesBySpace: [] });
      mockTaskManagerStart.fetch.mockRejectedValueOnce(new Error('es unavailable'));

      const result = await task.runTask({ taskInstance });

      expect(result.error).toBeUndefined();
      expect(mockLogger.warn).toHaveBeenCalled();
      expect(syncSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('hasAnyDataChanged', () => {
    it('should return true if maintenance windows changed', async () => {
      jest
        .spyOn(task, 'hasMWsChanged')
        .mockResolvedValue({ hasMWsChanged: true, totalMWs: 2 } as any);

      const res = await task.hasMWsChanged({
        taskState: { lastTotalMWs: 1 } as any,
        soClient: mockSoClient as any,
        changedSince: new Date().toISOString(),
        monitorMwsIds: ['mw-1'],
      });

      expect(res.hasMWsChanged).toBe(true);
    });

    it('should return false if nothing changed', async () => {
      jest
        .spyOn(task, 'hasMWsChanged')
        .mockResolvedValue({ hasMWsChanged: false, totalMWs: 1 } as any);

      const taskState = { lastTotalParams: 1, lastTotalMWs: 1 };

      const res = await task.hasMWsChanged({
        taskState: taskState as any,
        soClient: mockSoClient as any,
        changedSince: new Date().toISOString(),
        monitorMwsIds: ['mw-1'],
      });

      expect(res.hasMWsChanged).toBe(false);
    });
  });

  describe('hasMWsChanged', () => {
    it('returns true if updated MWs are found', async () => {
      // mock maintenance window client to return an updated MW
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockReturnValue([{ id: 'mw-1', updatedAt: '2024-01-02T00:00:00.000Z' }]);

      const { hasMWsChanged } = await task.hasMWsChanged({
        soClient: mockSoClient as any,
        changedSince: '2024-01-01T00:00:00.000Z',
        taskState: {
          lastTotalMWs: 5,
        } as any,
        monitorMwsIds: ['mw-1'],
      });
      expect(hasMWsChanged).toBe(true);
    });

    it('returns true if total number of MWs changed (missing ids)', async () => {
      //  returns no maintenance windows -> missing ids detected
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest.fn().mockReturnValue([]);

      const { hasMWsChanged } = await task.hasMWsChanged({
        soClient: mockSoClient as any,
        changedSince: '...',
        taskState: {
          lastTotalMWs: 5,
        } as any,
        monitorMwsIds: ['missing-mw'],
      });
      expect(hasMWsChanged).toBe(true);
    });

    it('returns false if no changes are detected', async () => {
      // bulkGet returns MWs updated before lastStartedAt and all ids present

      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockReturnValue([{ id: 'mw-1', updatedAt: '2023-01-01T00:00:00.000Z' }]);

      const { hasMWsChanged } = await task.hasMWsChanged({
        soClient: mockSoClient as any,
        changedSince: '2023-02-01T00:00:00.000Z',
        taskState: {
          lastTotalMWs: 5,
        } as any,
        monitorMwsIds: ['mw-1'],
      });
      expect(hasMWsChanged).toBe(false);
    });
  });

  describe('haveMWsUpdatedSince', () => {
    it('returns true when an MW was updated after the given timestamp', async () => {
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockResolvedValue([{ id: 'mw-1', updatedAt: '2024-06-01T10:00:05.000Z' }]);

      await expect(task.haveMWsUpdatedSince('2024-06-01T10:00:00.000Z', ['mw-1'])).resolves.toBe(
        true
      );
    });

    it('returns false when MW updates are not after the given timestamp', async () => {
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockResolvedValue([{ id: 'mw-1', updatedAt: '2024-06-01T09:59:59.000Z' }]);

      await expect(task.haveMWsUpdatedSince('2024-06-01T10:00:00.000Z', ['mw-1'])).resolves.toBe(
        false
      );
    });

    it('returns false when the updated MW is not referenced by any monitor', async () => {
      mockSyntheticsMonitorClient.getMaintenanceWindows = jest
        .fn()
        .mockResolvedValue([{ id: 'alerting-mw', updatedAt: '2024-06-01T10:00:05.000Z' }]);

      await expect(task.haveMWsUpdatedSince('2024-06-01T10:00:00.000Z', ['mw-1'])).resolves.toBe(
        false
      );
    });
  });

  describe('syncGlobalParams', () => {
    it('should fetch all configs and edit monitors on private locations', async () => {
      const mockAllPrivateLocations = [{ id: 'pl-1', name: 'Private Location 1' }];

      // Mocking the return of getAllMonitorConfigs
      jest.spyOn(task.deployPackagePolicies, 'getAllMonitorConfigs').mockResolvedValue({
        configsBySpaces: {
          space1: [
            {
              config: { id: 'm1', locations: [{ name: 'pl-1', isServiceManaged: false }] },
              globalParams: { global: 'param' },
            },
          ],
        },
        monitorSpaceIds: new Set(['space1']),
        maintenanceWindows: [],
      } as any);

      jest
        .spyOn(task, 'parseLocations')
        .mockReturnValue({ privateLocations: ['pl-1'], publicLocations: [] } as any);

      await task.deployPackagePolicies.syncAllPackagePolicies({
        allPrivateLocations: mockAllPrivateLocations as any,
        soClient: mockSoClient as any,
        spaceIdToSync: 'space1',
        encryptedSavedObjects: mockEncryptedSoClient as any,
      });

      expect(task.deployPackagePolicies.getAllMonitorConfigs).toHaveBeenCalled();
      expect(mockSyntheticsMonitorClient.privateLocationAPI.editMonitors).toHaveBeenCalledWith(
        expect.any(Array),
        mockAllPrivateLocations,
        'space1',
        [],
        undefined
      );
    });

    it('should not call editMonitors if no monitors are on private locations', async () => {
      jest.spyOn(task.deployPackagePolicies, 'getAllMonitorConfigs').mockResolvedValue({
        configsBySpaces: {
          space1: [{ config: { id: 'm1', locations: [] }, globalParams: {} }],
        },
        spaceIds: new Set(['space1']),
        maintenanceWindows: [],
      } as any);

      // This monitor has no private locations
      jest
        .spyOn(task, 'parseLocations')
        .mockReturnValue({ privateLocations: [], publicLocations: [] } as any);

      await task.deployPackagePolicies.syncAllPackagePolicies({
        allPrivateLocations: [],
        soClient: mockSoClient as any,
        encryptedSavedObjects: mockEncryptedSoClient as any,
        spaceIdToSync: 'space1',
      });

      expect(mockSyntheticsMonitorClient.privateLocationAPI.editMonitors).not.toHaveBeenCalled();
    });
  });

  describe('parseLocations', () => {
    it('separates private and public locations correctly', () => {
      const config = {
        locations: [
          { name: 'private1', isServiceManaged: false },
          { name: 'public1', isServiceManaged: true },
          { name: 'private2', isServiceManaged: false },
        ],
      };
      const { privateLocations, publicLocations } = task.parseLocations(config as any);
      expect(privateLocations).toHaveLength(2);
      expect(publicLocations).toHaveLength(1);
      expect(privateLocations[0]).toEqual({ name: 'private1', isServiceManaged: false });
      expect(publicLocations[0]).toEqual({ name: 'public1', isServiceManaged: true });
    });

    it('handles empty locations array', () => {
      const config = { locations: [] };
      const { privateLocations, publicLocations } = task.parseLocations(config as any);
      expect(privateLocations).toHaveLength(0);
      expect(publicLocations).toHaveLength(0);
    });
  });

  describe('schedule resolution in runTask', () => {
    const mockPrivateLocations = [
      { id: 'pl-1', label: 'Private Location 1', isServiceManaged: false, agentPolicyId: 'p-1' },
    ];

    beforeEach(() => {
      jest.spyOn(task, 'hasMWsChanged').mockResolvedValue({ hasMWsChanged: false } as any);
      jest.spyOn(task, 'fetchMonitorMwsIds').mockResolvedValue(['mw-1']);
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockResolvedValue(mockPrivateLocations as any);
    });

    it('returns the safety-net interval even when the instance still has a 5m schedule', async () => {
      const taskInstance = { ...getMockTaskInstance(), schedule: { interval: '5m' } };
      const result = await task.runTask({ taskInstance });
      expect(scheduleOf(result)).toEqual({ interval: DEFAULT_TASK_SCHEDULE });
    });

    it('returns DEFAULT_TASK_SCHEDULE when the instance has no schedule', async () => {
      const taskInstance = getMockTaskInstance();
      const result = await task.runTask({ taskInstance });
      expect(scheduleOf(result)).toEqual({ interval: DEFAULT_TASK_SCHEDULE });
    });
  });

  // Replace old monitorsHaveMaintenanceWindows tests with fetchMonitorMwsIds tests
  describe('fetchMonitorMwsIds', () => {
    it('returns the combined unique ids from monitor and legacy aggregations', async () => {
      mockSoClient.find.mockResolvedValue({
        aggregations: {
          monitorMws: { buckets: [{ key: 'a' }, { key: 'b' }] },
          legacyMonitorsMws: { buckets: [{ key: 'b' }, { key: 'c' }] },
        },
      } as any);

      const res = await task.fetchMonitorMwsIds(mockSoClient as any);
      expect(res).toEqual(expect.arrayContaining(['a', 'b', 'c']));
      expect(mockSoClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: expect.anything(),
          perPage: 0,
          namespaces: [expect.any(String)],
          aggs: expect.any(Object),
        })
      );
    });

    it('returns empty array when aggregations are missing', async () => {
      mockSoClient.find.mockResolvedValue({} as any);

      const res = await task.fetchMonitorMwsIds(mockSoClient as any);
      expect(res).toEqual([]);
    });
  });
});

describe('runTaskPerPrivateLocation', () => {
  const mockIdleTasks = (tasks: Array<ReturnType<typeof taskManagerMock.createTask>>) => {
    mockTaskManagerStart.fetch.mockResolvedValue({ docs: tasks, versionMap: new Map() });
    mockTaskManagerStart.bulkGet.mockResolvedValue(
      tasks
        .filter((doc) => Boolean((doc.state as any)?.privateLocationId))
        .map((value) => ({ tag: 'ok' as const, value }))
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIdleTasks([]);
  });

  it('schedules a one-shot task for the location when no idle task is queued', async () => {
    await runTaskPerPrivateLocation({ server: mockServerSetup as any, privateLocationId: 'pl-1' });

    expect(mockTaskManagerStart.fetch).toHaveBeenCalledWith({
      size: 1000,
      query: {
        bool: {
          filter: [
            { term: { 'task.taskType': 'Synthetics:Sync-Private-Location-Monitors' } },
            { term: { 'task.status': TaskStatus.Idle } },
          ],
        },
      },
    });
    expect(mockTaskManagerStart.bulkGet).not.toHaveBeenCalled();
    expect(mockTaskManagerStart.schedule).toHaveBeenCalledWith(
      expect.objectContaining({
        taskType: 'Synthetics:Sync-Private-Location-Monitors',
        state: { privateLocationId: 'pl-1' },
      })
    );
  });

  it('skips scheduling when an idle sync task for the same location is already queued', async () => {
    mockIdleTasks([
      taskManagerMock.createTask({
        id: 'idle-1',
        taskType: 'Synthetics:Sync-Private-Location-Monitors',
        status: TaskStatus.Idle,
        state: { privateLocationId: 'pl-1' },
      }),
    ]);

    await runTaskPerPrivateLocation({ server: mockServerSetup as any, privateLocationId: 'pl-1' });

    expect(mockTaskManagerStart.bulkGet).toHaveBeenCalledWith(['idle-1']);
    expect(mockTaskManagerStart.schedule).not.toHaveBeenCalled();
  });

  it('still schedules when a stale search hit was already claimed or deleted in realtime bulkGet', async () => {
    const staleTask = taskManagerMock.createTask({
      id: 'just-claimed',
      taskType: 'Synthetics:Sync-Private-Location-Monitors',
      status: TaskStatus.Idle,
      state: { privateLocationId: 'pl-1' },
    });
    mockTaskManagerStart.fetch.mockResolvedValue({ docs: [staleTask], versionMap: new Map() });
    mockTaskManagerStart.bulkGet.mockResolvedValue([
      { tag: 'ok', value: { ...staleTask, status: TaskStatus.Running } },
    ]);

    await runTaskPerPrivateLocation({ server: mockServerSetup as any, privateLocationId: 'pl-1' });

    expect(mockTaskManagerStart.schedule).toHaveBeenCalledTimes(1);
  });

  it('still schedules when only another location or the recurring singleton is idle', async () => {
    mockIdleTasks([
      taskManagerMock.createTask({
        taskType: 'Synthetics:Sync-Private-Location-Monitors',
        status: TaskStatus.Idle,
        state: { lastStartedAt: '2026-01-01T00:00:00.000Z' },
      }),
      taskManagerMock.createTask({
        taskType: 'Synthetics:Sync-Private-Location-Monitors',
        status: TaskStatus.Idle,
        state: { privateLocationId: 'pl-other' },
      }),
    ]);

    await runTaskPerPrivateLocation({ server: mockServerSetup as any, privateLocationId: 'pl-1' });

    expect(mockTaskManagerStart.schedule).toHaveBeenCalledTimes(1);
  });

  it('carries the previous agent policy in the task state', async () => {
    await runTaskPerPrivateLocation({
      server: mockServerSetup as any,
      privateLocationId: 'pl-1',
      previousAgentPolicyId: 'policy-old',
    });

    expect(mockTaskManagerStart.schedule).toHaveBeenCalledWith(
      expect.objectContaining({
        state: { privateLocationId: 'pl-1', previousAgentPolicyId: 'policy-old' },
      })
    );
  });

  it('still schedules an agent-policy move when the queued idle task has no matching previousAgentPolicyId', async () => {
    mockIdleTasks([
      taskManagerMock.createTask({
        taskType: 'Synthetics:Sync-Private-Location-Monitors',
        status: TaskStatus.Idle,
        state: { privateLocationId: 'pl-1' },
      }),
    ]);

    await runTaskPerPrivateLocation({
      server: mockServerSetup as any,
      privateLocationId: 'pl-1',
      previousAgentPolicyId: 'policy-old',
    });

    expect(mockTaskManagerStart.schedule).toHaveBeenCalledWith(
      expect.objectContaining({
        state: { privateLocationId: 'pl-1', previousAgentPolicyId: 'policy-old' },
      })
    );
  });

  it('skips scheduling an agent-policy move when an idle task already carries the same previousAgentPolicyId', async () => {
    mockIdleTasks([
      taskManagerMock.createTask({
        taskType: 'Synthetics:Sync-Private-Location-Monitors',
        status: TaskStatus.Idle,
        state: { privateLocationId: 'pl-1', previousAgentPolicyId: 'policy-old' },
      }),
    ]);

    await runTaskPerPrivateLocation({
      server: mockServerSetup as any,
      privateLocationId: 'pl-1',
      previousAgentPolicyId: 'policy-old',
    });

    expect(mockTaskManagerStart.schedule).not.toHaveBeenCalled();
  });

  it('still schedules if checking for existing idle tasks fails', async () => {
    mockTaskManagerStart.fetch.mockRejectedValueOnce(new Error('es unavailable'));

    await runTaskPerPrivateLocation({ server: mockServerSetup as any, privateLocationId: 'pl-1' });

    expect(mockLogger.warn).toHaveBeenCalled();
    expect(mockTaskManagerStart.schedule).toHaveBeenCalledTimes(1);
  });
});

describe('runTasksForPrivateLocations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTaskManagerStart.fetch.mockResolvedValue({ docs: [], versionMap: new Map() });
    mockTaskManagerStart.bulkGet.mockResolvedValue([]);
  });

  it('fetches idle sync tasks once and skips locations that already have one queued', async () => {
    const queuedTask = taskManagerMock.createTask({
      id: 'idle-pl1',
      taskType: 'Synthetics:Sync-Private-Location-Monitors',
      status: TaskStatus.Idle,
      state: { privateLocationId: 'pl-1' },
    });
    mockTaskManagerStart.fetch.mockResolvedValue({ docs: [queuedTask], versionMap: new Map() });
    mockTaskManagerStart.bulkGet.mockResolvedValue([{ tag: 'ok', value: queuedTask }]);

    await runTasksForPrivateLocations({
      server: mockServerSetup as any,
      privateLocationIds: ['pl-1', 'pl-2'],
    });

    expect(mockTaskManagerStart.fetch).toHaveBeenCalledTimes(1);
    expect(mockTaskManagerStart.bulkGet).toHaveBeenCalledTimes(1);
    expect(mockTaskManagerStart.schedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManagerStart.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ state: { privateLocationId: 'pl-2' } })
    );
  });

  it('keeps scheduling the remaining locations when one fails to schedule', async () => {
    mockTaskManagerStart.schedule.mockRejectedValueOnce(new Error('schedule failed'));

    await expect(
      runTasksForPrivateLocations({
        server: mockServerSetup as any,
        privateLocationIds: ['pl-1', 'pl-2'],
      })
    ).resolves.toBeUndefined();

    expect(mockTaskManagerStart.schedule).toHaveBeenCalledTimes(2);
    expect(mockTaskManagerStart.schedule).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: { privateLocationId: 'pl-2' } })
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to schedule sync for private location [pl-1]'),
      expect.anything()
    );
  });

  it('does not query task manager when given no locations', async () => {
    await runTasksForPrivateLocations({ server: mockServerSetup as any, privateLocationIds: [] });

    expect(mockTaskManagerStart.fetch).not.toHaveBeenCalled();
    expect(mockTaskManagerStart.schedule).not.toHaveBeenCalled();
  });
});

describe('runSynPrivateLocationMonitorsTaskSoon', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should schedule the task to run soon successfully', async () => {
    await runSynPrivateLocationMonitorsTaskSoon({ server: mockServerSetup as any });

    expect(mockLogger.debug).toHaveBeenCalledWith(
      'Scheduling Synthetics sync private location monitors task soon'
    );
    expect(mockTaskManagerStart.runSoon).toHaveBeenCalledWith(
      'Synthetics:Sync-Private-Location-Monitors-single-instance'
    );
    expect(mockLogger.debug).toHaveBeenCalledWith(
      'Synthetics sync private location task scheduled successfully'
    );
  });

  it('should log and rethrow if scheduling fails', async () => {
    const error = new Error('Failed to run soon');
    mockTaskManagerStart.runSoon.mockRejectedValue(error);

    // rethrown so an HTTP caller cannot be told the sync was scheduled when it
    // was not; fire-and-forget callers attach their own `catch`
    await expect(
      runSynPrivateLocationMonitorsTaskSoon({ server: mockServerSetup as any, retries: 0 })
    ).rejects.toThrow('Failed to run soon');

    expect(mockLogger.error).toHaveBeenCalledWith(
      `Error scheduling Synthetics sync private location monitors task: ${error.message}`,
      {
        error,
      }
    );
  });
});
