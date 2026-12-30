/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server/plugin';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';
import type {
  ConcreteTaskInstance,
  IntervalSchedule,
  RruleSchedule,
} from '@kbn/task-manager-plugin/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import moment from 'moment';
import { MAINTENANCE_WINDOW_SAVED_OBJECT_TYPE } from '@kbn/maintenance-windows-plugin/common';
import pRetry from 'p-retry';
import {
  legacyMonitorAttributes,
  syntheticsMonitorAttributes,
  syntheticsMonitorSOTypes,
} from '../../common/types/saved_objects';
import {
  DeployPrivateLocationMonitors,
  formatFailedCreates,
} from './deploy_private_location_monitors';
import type { HeartbeatConfig } from '../../common/runtime_types';
import type { SyntheticsMonitorClient } from '../synthetics_service/synthetics_monitor/synthetics_monitor_client';
import { getPrivateLocations } from '../synthetics_service/get_private_locations';
import { bumpAgentPolicyRevision } from '../synthetics_service/private_location/package_policy_service';
import type { SyntheticsServerSetup } from '../types';

const TASK_TYPE = 'Synthetics:Sync-Private-Location-Monitors';
export const PRIVATE_LOCATIONS_SYNC_TASK_ID = `${TASK_TYPE}-single-instance`;
/**
 * TM deletes a task with no schedule after it runs, which would break
 * `runSoon` (MW mutations and Sync now). This interval is only a safety net
 * for a missed notifyChange / leftover cleanup — not the MW trigger.
 */
export const DEFAULT_TASK_SCHEDULE = '1h';
// Must exceed DEFAULT_TASK_SCHEDULE, or the safety-net run always resets its lookback.
const MAX_LOOKBACK_HOURS = 48;

// A failed sync must not wait for the next safety-net run, but retries are bounded.
export const FAILED_RUN_RETRY_DELAY_MS = 5 * 60 * 1000;
export const MAX_FAILED_RUN_RETRIES = 3;

export interface SyncTaskState extends Record<string, unknown> {
  lastStartedAt: string;
  disableAutoSync?: boolean;
  privateLocationId?: string;
  /** Agent policy the location just moved away from; its revision is bumped after the sync. */
  previousAgentPolicyId?: string;
  failedRunCount?: number;
  /** Start of the last run that completed without error; failed and skipped runs keep the previous value. */
  lastSuccessfulSyncAt?: string;
}

export type CustomTaskInstance = Omit<ConcreteTaskInstance, 'state'> & {
  state: Partial<SyncTaskState>;
};

// TM forbids `runAt` and `schedule` on the same result object.
export type SyncTaskRunResult =
  | { state: SyncTaskState; error?: Error; schedule: IntervalSchedule | RruleSchedule }
  | { state: SyncTaskState; error?: Error; runAt: Date }
  | { state: SyncTaskState; error?: Error };

export class SyncPrivateLocationMonitorsTask {
  public deployPackagePolicies: DeployPrivateLocationMonitors;
  constructor(
    public serverSetup: SyntheticsServerSetup,
    public syntheticsMonitorClient: SyntheticsMonitorClient
  ) {
    this.deployPackagePolicies = new DeployPrivateLocationMonitors(
      serverSetup,
      syntheticsMonitorClient
    );
  }

  registerTaskDefinition(taskManager: TaskManagerSetupContract) {
    taskManager.registerTaskDefinitions({
      [TASK_TYPE]: {
        title: 'Synthetics Sync Private Location Monitors Task',
        description:
          'This task syncs private location monitor package policies, handling maintenance window changes.',
        timeout: '10m',
        maxAttempts: 2,
        createTaskRunner: ({ taskInstance }) => {
          return {
            run: async () => {
              return this.runTask({ taskInstance });
            },
          };
        },
      },
    });
  }

  public async runTask({
    taskInstance,
  }: {
    taskInstance: CustomTaskInstance;
  }): Promise<SyncTaskRunResult> {
    this.debugLog(
      `Syncing private location monitors, current task state is ${JSON.stringify(
        taskInstance.state
      )}`
    );

    const {
      coreStart: { savedObjects },
      logger,
      encryptedSavedObjects,
    } = this.serverSetup;

    let lastStartedAt = taskInstance.state.lastStartedAt;
    // On first run or after a long outage, avoid syncing everything: look back 10 minutes only.
    if (
      !lastStartedAt ||
      moment(lastStartedAt).isBefore(moment().subtract(MAX_LOOKBACK_HOURS, 'hour'))
    ) {
      lastStartedAt = moment().subtract(10, 'minute').toISOString();
    }
    const taskState = this.getNewTaskState({ taskInstance });
    const syncedState: SyncTaskState = {
      ...taskState,
      lastSuccessfulSyncAt: taskState.lastStartedAt,
    };
    const schedule = { interval: DEFAULT_TASK_SCHEDULE };

    try {
      const soClient = savedObjects.createInternalRepository([
        MAINTENANCE_WINDOW_SAVED_OBJECT_TYPE,
      ]);
      const allPrivateLocations = await getPrivateLocations(soClient, ALL_SPACES_ID);

      const { privateLocationId, previousAgentPolicyId } = taskInstance.state;
      if (privateLocationId) {
        await pruneDuplicateIdlePerLocationSyncTasks({
          server: this.serverSetup,
          currentTaskId: taskInstance.id,
          privateLocationId,
          previousAgentPolicyId,
          startedAt: taskInstance.startedAt ?? new Date(),
        });

        // This instance is one-shot, so never return a schedule: task manager
        // would turn a failed run into a recurring task. A failed run keeps the
        // location in state so the retry re-runs this branch instead of the MW sync.
        const retryState = taskInstance.state as SyncTaskState;
        const doneState = {
          ...taskInstance.state,
          privateLocationId: undefined,
          previousAgentPolicyId: undefined,
        } as SyncTaskState;

        try {
          const { failedCreatesBySpace } = await this.deployPackagePolicies.syncAllPackagePolicies({
            allPrivateLocations,
            encryptedSavedObjects,
            privateLocationId,
            soClient: savedObjects.createInternalRepository(),
          });

          if (failedCreatesBySpace.length > 0) {
            // surface it as a task failure rather than a silent success
            const error = new Error(formatFailedCreates(failedCreatesBySpace));
            logger.error(
              `Sync of private location monitors failed for location ${privateLocationId}: ${error.message}`
            );
            return { error, state: retryState };
          }
        } catch (error) {
          logger.error(
            `Sync of private location monitors failed for location ${privateLocationId}: ${error.message}`
          );
          return { error, state: retryState };
        } finally {
          // Policies written with a sharding condition skip Fleet's own bump, which
          // would leave agents on the old policy still running the moved monitors.
          if (previousAgentPolicyId) {
            await bumpAgentPolicyRevision(this.serverSetup, previousAgentPolicyId).catch((error) =>
              logger.error(
                `Failed to bump revision of previous agent policy ${previousAgentPolicyId}: ${error.message}`
              )
            );
          }
        }

        return { state: doneState };
      }

      if (allPrivateLocations.length === 0) {
        this.debugLog(`No private locations found, skipping sync of private location monitors`);
        return { state: syncedState, schedule };
      }

      if (taskState.disableAutoSync) {
        this.debugLog(`Auto sync is disabled, skipping sync of private location monitors`);
        return { state: taskState, schedule };
      }

      const monitorMwsIds = await this.fetchMonitorMwsIds(soClient);
      if (monitorMwsIds.length === 0) {
        this.debugLog(
          `No monitors with maintenance windows found, skipping sync of private location monitors`
        );
        return { state: syncedState, schedule };
      }

      const { hasMWsChanged, updatedMWs, missingMWIds, maintenanceWindows } =
        await this.hasMWsChanged({
          soClient,
          taskState,
          lastStartedAt,
          monitorMwsIds,
        });

      const dataChangeSync = hasMWsChanged && !taskState.disableAutoSync;
      if (dataChangeSync) {
        this.debugLog(`Syncing private location monitors because data has changed`);

        await this.deployPackagePolicies.syncPackagePoliciesForMws({
          allPrivateLocations,
          soClient,
          updatedMWs,
          missingMWIds,
          // this is passed so we don't have to fetch them again in the method
          maintenanceWindows,
        });

        this.debugLog(`Sync of private location monitors succeeded`);
      } else {
        if (taskState.disableAutoSync) {
          this.debugLog(`Auto sync is disabled, skipping sync of private location monitors`);
        } else {
          this.debugLog(
            `No data has changed since last run ${lastStartedAt}, skipping sync of private location monitors`
          );
        }
      }

      // Only `updatedAt` after this run's start — missing IDs persist after a
      // sync and would schedule follow-ups forever.
      if (await this.haveMWsUpdatedSince(taskState.lastStartedAt, monitorMwsIds)) {
        this.debugLog(
          `Maintenance windows changed during this run; scheduling an immediate follow-up`
        );
        return { state: syncedState, runAt: new Date() };
      }
    } catch (error) {
      logger.error(`Sync of private location monitors failed: ${error.message}`);
      if (taskInstance.state.privateLocationId) {
        // One-shot: no schedule (it would make the task recurring), and keep the location for the retry.
        return { error, state: taskInstance.state as SyncTaskState };
      }
      const failedRunCount = (taskInstance.state.failedRunCount ?? 0) + 1;
      if (failedRunCount > MAX_FAILED_RUN_RETRIES) {
        logger.error(
          `Giving up retrying the sync of private location monitors after ${MAX_FAILED_RUN_RETRIES} retries`
        );
        // Keep the window start: advancing it would hide the edits these runs failed to apply.
        return { error, state: { ...taskState, lastStartedAt }, schedule };
      }
      // Keep the window start so the retry still sees the MW edits this run missed.
      return {
        error,
        state: { ...taskState, lastStartedAt, failedRunCount },
        runAt: new Date(Date.now() + FAILED_RUN_RETRY_DELAY_MS),
      };
    }

    return { state: syncedState, schedule };
  }

  getNewTaskState({ taskInstance }: { taskInstance: CustomTaskInstance }): SyncTaskState {
    const startedAt = taskInstance.startedAt || new Date();

    return {
      lastStartedAt: startedAt.toISOString(),
      disableAutoSync: taskInstance.state.disableAutoSync ?? false,
      lastSuccessfulSyncAt: taskInstance.state.lastSuccessfulSyncAt,
    };
  }

  start = async () => {
    const {
      pluginsStart: { taskManager },
    } = this.serverSetup;
    this.debugLog(`Scheduling private location task`);

    const schedule: IntervalSchedule = { interval: DEFAULT_TASK_SCHEDULE };
    let previousInterval: string | undefined;
    try {
      const existingTask = await taskManager.get(PRIVATE_LOCATIONS_SYNC_TASK_ID);
      previousInterval = (existingTask.schedule as IntervalSchedule | undefined)?.interval;
    } catch {
      // task doesn't exist yet
    }

    await taskManager.ensureScheduled({
      id: PRIVATE_LOCATIONS_SYNC_TASK_ID,
      state: {},
      schedule,
      taskType: TASK_TYPE,
      params: {},
    });

    // Overwriting 5m / a user interval with 1h would otherwise delay the next
    // run by a day, including in-progress cleanup retries.
    if (previousInterval && previousInterval !== DEFAULT_TASK_SCHEDULE) {
      try {
        await runSynPrivateLocationMonitorsTaskSoon({ server: this.serverSetup });
      } catch {
        // already logged; the safety-net schedule still runs
      }
    }
    this.debugLog(`Sync private location monitors task scheduled successfully`);
  };

  parseLocations(config: HeartbeatConfig) {
    const { locations } = config;

    const privateLocations = locations.filter((loc) => !loc.isServiceManaged);
    const publicLocations = locations.filter((loc) => loc.isServiceManaged);

    return { privateLocations, publicLocations };
  }

  async fetchMonitorMwsIds(soClient: SavedObjectsClientContract) {
    const monitorsWithMws = await soClient.find<
      unknown,
      {
        monitorMws: {
          buckets: Array<{ key: string; doc_count: number }>;
        };
        legacyMonitorsMws: {
          buckets: Array<{ key: string; doc_count: number }>;
        };
      }
    >({
      type: syntheticsMonitorSOTypes,
      perPage: 0,
      namespaces: [ALL_SPACES_ID],
      fields: [],
      aggs: {
        monitorMws: {
          terms: { field: `${syntheticsMonitorAttributes}.maintenance_windows`, size: 1000 },
        },
        legacyMonitorsMws: {
          terms: { field: `${legacyMonitorAttributes}.maintenance_windows`, size: 1000 },
        },
      },
    });
    const { monitorMws, legacyMonitorsMws } = monitorsWithMws.aggregations || {};
    const monitorMwsIds = monitorMws?.buckets.map((b) => b.key) || [];
    const legacyMonitorMwsIds = legacyMonitorsMws?.buckets.map((b) => b.key) || [];

    this.debugLog(`Fetched monitor MWs IDs: ${JSON.stringify(monitorMwsIds)}`);
    this.debugLog(`Fetched legacy monitor MWs IDs: ${JSON.stringify(legacyMonitorMwsIds)}`);

    return Array.from(new Set([...monitorMwsIds, ...legacyMonitorMwsIds]));
  }

  async hasMWsChanged({
    lastStartedAt,
    monitorMwsIds,
  }: {
    soClient: SavedObjectsClientContract;
    lastStartedAt: string;
    taskState: SyncTaskState;
    monitorMwsIds: string[];
  }) {
    const maintenanceWindows =
      (await this.syntheticsMonitorClient.getMaintenanceWindows(ALL_SPACES_ID)) ?? [];
    // check if any of the MWs were updated since the last run
    const updatedMWs = maintenanceWindows.filter((mw) => {
      const updatedAt = mw.updatedAt;
      return moment(updatedAt).isAfter(moment(lastStartedAt));
    });

    this.debugLog(`Updated MWs: ${updatedMWs.map((mw) => mw.id).join(', ')}`);

    // check if any MWs are missing
    const missingMWIds = monitorMwsIds.filter((mwId) => {
      return !maintenanceWindows.find((mw) => mw.id === mwId);
    });

    this.debugLog('Missing MW IDs: ' + JSON.stringify(missingMWIds));

    return {
      hasMWsChanged: updatedMWs.length > 0 || missingMWIds.length > 0,
      updatedMWs,
      missingMWIds,
      maintenanceWindows: maintenanceWindows.filter((mw) => monitorMwsIds.includes(mw.id)),
    };
  }

  async haveMWsUpdatedSince(sinceIso: string, monitorMwsIds: string[]): Promise<boolean> {
    const maintenanceWindows =
      (await this.syntheticsMonitorClient.getMaintenanceWindows(ALL_SPACES_ID)) ?? [];
    const monitorMwIds = new Set(monitorMwsIds);
    return maintenanceWindows.some((mw) => {
      if (!monitorMwIds.has(mw.id)) {
        return false;
      }
      const updatedAt = mw.updatedAt;
      return Boolean(updatedAt) && moment(updatedAt).isAfter(moment(sinceIso));
    });
  }

  debugLog = (message: string) => {
    this.serverSetup.logger.debug(`[SyncPrivateLocationMonitorsTask] ${message}`);
  };
}

/**
 * Asks task manager to run the private-location sync task now.
 *
 * Throws when scheduling ultimately fails (for example the task is already
 * running and cannot be re-run within the retry window). Callers that answer an
 * HTTP request must propagate that: a swallowed failure meant the caller was told
 * the sync had been scheduled when nothing had been, and the work only happened
 * whenever the periodic interval next came around. Fire-and-forget callers are
 * expected to attach their own `catch`.
 */
export const runSynPrivateLocationMonitorsTaskSoon = async ({
  server,
  retries = 5,
}: {
  server: SyntheticsServerSetup;
  retries?: number;
}) => {
  try {
    await pRetry(
      async () => {
        const {
          logger,
          pluginsStart: { taskManager },
        } = server;
        logger.debug(`Scheduling Synthetics sync private location monitors task soon`);
        await taskManager.runSoon(PRIVATE_LOCATIONS_SYNC_TASK_ID);
        logger.debug(`Synthetics sync private location task scheduled successfully`);
      },
      {
        retries,
      }
    );
  } catch (error) {
    server.logger.error(
      `Error scheduling Synthetics sync private location monitors task: ${error.message}`,
      { error }
    );
    throw error;
  }
};

export const disableSyncPrivateLocationTask = async ({
  server,
  disableAutoSync,
}: {
  server: SyntheticsServerSetup;
  disableAutoSync: boolean;
}) => {
  const {
    logger,
    pluginsStart: { taskManager },
  } = server;
  logger.debug(
    `Setting Synthetics sync private location monitors disableAutoSync to ${disableAutoSync}`
  );
  await taskManager.bulkUpdateState([PRIVATE_LOCATIONS_SYNC_TASK_ID], (state) => ({
    ...state,
    disableAutoSync,
  }));
  logger.debug(`Synthetics sync private location monitors disableAutoSync set successfully`);
};

const fetchIdlePerLocationSyncTasks = async (
  server: SyntheticsServerSetup
): Promise<ConcreteTaskInstance[]> => {
  const {
    logger,
    pluginsStart: { taskManager },
  } = server;
  try {
    const { docs } = await taskManager.fetch({
      size: 1000,
      query: {
        bool: {
          filter: [
            { term: { 'task.taskType': TASK_TYPE } },
            { term: { 'task.status': TaskStatus.Idle } },
          ],
        },
      },
    });
    const candidateIds = docs
      .filter((doc) =>
        Boolean((doc.state as Partial<SyncTaskState> | undefined)?.privateLocationId)
      )
      .map(({ id }) => id);
    if (candidateIds.length === 0) {
      return [];
    }
    // `_search` can lag behind claim/complete/remove by up to ES's refresh interval;
    // re-read via realtime `_mget` so neither dedupe nor pruning acts on stale hits.
    const fetched = await taskManager.bulkGet(candidateIds);
    return fetched
      .filter(
        (item): item is { tag: 'ok'; value: ConcreteTaskInstance } =>
          item.tag === 'ok' && item.value.status === TaskStatus.Idle
      )
      .map(({ value }) => value);
  } catch (error) {
    logger.warn('[SyncPrivateLocationMonitorsTask] Failed to fetch idle per-location sync tasks', {
      error,
    });
    return [];
  }
};

/**
 * Removes redundant idle one-shot sync tasks for the same location that were
 * already queued before this run started (e.g. a backlog built up while sync
 * was excluded prior to upgrading). Leaves tasks scheduled after this run
 * started and tasks carrying a different `previousAgentPolicyId` untouched.
 */
const pruneDuplicateIdlePerLocationSyncTasks = async ({
  server,
  currentTaskId,
  privateLocationId,
  previousAgentPolicyId,
  startedAt,
}: {
  server: SyntheticsServerSetup;
  currentTaskId: string;
  privateLocationId: string;
  previousAgentPolicyId?: string;
  startedAt: Date;
}): Promise<void> => {
  const {
    logger,
    pluginsStart: { taskManager },
  } = server;
  const idleTasks = await fetchIdlePerLocationSyncTasks(server);
  const duplicateIds = idleTasks
    .filter((doc) => {
      if (doc.id === currentTaskId || doc.scheduledAt.getTime() > startedAt.getTime()) {
        return false;
      }
      const state = doc.state as Partial<SyncTaskState> | undefined;
      if (state?.privateLocationId !== privateLocationId) {
        return false;
      }
      return !state.previousAgentPolicyId || state.previousAgentPolicyId === previousAgentPolicyId;
    })
    .map(({ id }) => id);

  if (duplicateIds.length === 0) {
    return;
  }

  try {
    await taskManager.bulkRemove(duplicateIds);
    logger.info(
      `[SyncPrivateLocationMonitorsTask] Pruned ${duplicateIds.length} duplicate idle sync task(s) for private location [${privateLocationId}]`
    );
  } catch (error) {
    logger.warn(
      `[SyncPrivateLocationMonitorsTask] Failed to prune duplicate idle sync tasks for private location [${privateLocationId}]`,
      { error }
    );
  }
};

const hasMatchingIdleTask = (
  idleTasks: ConcreteTaskInstance[],
  privateLocationId: string,
  previousAgentPolicyId?: string
): boolean =>
  idleTasks.some((task) => {
    const state = task.state as Partial<SyncTaskState> | undefined;
    if (state?.privateLocationId !== privateLocationId) {
      return false;
    }
    // Any pending sync for the location covers a plain sync request, but an
    // agent-policy move needs its previousAgentPolicyId carried so the old policy
    // still gets bumped.
    return !previousAgentPolicyId || state.previousAgentPolicyId === previousAgentPolicyId;
  });

const schedulePerLocationSync = async ({
  server,
  privateLocationId,
  previousAgentPolicyId,
  idleTasks,
}: {
  server: SyntheticsServerSetup;
  privateLocationId: string;
  previousAgentPolicyId?: string;
  idleTasks: ConcreteTaskInstance[];
}) => {
  const {
    logger,
    pluginsStart: { taskManager },
  } = server;

  if (hasMatchingIdleTask(idleTasks, privateLocationId, previousAgentPolicyId)) {
    logger.debug(
      `Skipping scheduling sync task for private location [${privateLocationId}]: an idle sync task is already queued`
    );
    return;
  }

  // `schedule`, not `ensureScheduled`: this is one-shot work, and a fixed id made
  // it unreliable (`ensureScheduled` only updates interval schedules, so an in-flight
  // task swallowed new requests). Checking only `idle` tasks above still lets a
  // follow-up run queue behind an in-flight task while preventing unbounded duplicate
  // backlogs if sync is paused or excluded.
  await taskManager.schedule({
    params: {},
    taskType: TASK_TYPE,
    runAt: new Date(Date.now() + 3 * 1000),
    state: { privateLocationId, ...(previousAgentPolicyId && { previousAgentPolicyId }) },
  });
};

export const runTaskPerPrivateLocation = async ({
  server,
  privateLocationId,
  previousAgentPolicyId,
}: {
  server: SyntheticsServerSetup;
  privateLocationId: string;
  previousAgentPolicyId?: string;
}) => {
  const idleTasks = await fetchIdlePerLocationSyncTasks(server);
  await schedulePerLocationSync({ server, privateLocationId, previousAgentPolicyId, idleTasks });
};

/** Schedules one-shot sync tasks for multiple locations with a single idle-task lookup. */
export const runTasksForPrivateLocations = async ({
  server,
  privateLocationIds,
}: {
  server: SyntheticsServerSetup;
  privateLocationIds: string[];
}) => {
  if (privateLocationIds.length === 0) {
    return;
  }
  const idleTasks = await fetchIdlePerLocationSyncTasks(server);
  for (const privateLocationId of privateLocationIds) {
    // One location failing to schedule must not stop the others, or the clean up that
    // called this: its deletions of leftovers on unaffected locations still need to run.
    try {
      await schedulePerLocationSync({ server, privateLocationId, idleTasks });
    } catch (error) {
      server.logger.error(
        `[SyncPrivateLocationMonitorsTask] Failed to schedule sync for private location [${privateLocationId}]: ${error.message}`,
        { error }
      );
    }
  }
};
