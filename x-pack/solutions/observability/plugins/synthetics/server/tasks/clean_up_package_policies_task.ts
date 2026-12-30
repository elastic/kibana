/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
} from '@kbn/task-manager-plugin/server';
import { schema } from '@kbn/config-schema';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';
import { getPrivateLocations } from '../synthetics_service/get_private_locations';
import type { SyntheticsServerSetup } from '../types';
import { getFilterForTestNowRun } from './test_now_run_filter';
import {
  PACKAGE_POLICY_SCAN_PAGE_SIZE,
  deletePackagePolicies,
  findLeftoverPackagePolicies,
  partitionLeftoverPoliciesByAgentPolicy,
} from './clean_up_duplicate_policies';
import { runTasksForPrivateLocations } from './sync_private_locations_monitors_task';

export const SYNTHETICS_SERVICE_CLEAN_UP_TASK_TYPE = 'Synthetics:Clean-Up-Package-Policies';
export const SYNTHETICS_SERVICE_CLEAN_UP_TASK_ID =
  'SyntheticsService:clean-up-package-policies-task-id';
const DAILY_INTERVAL = '24h';
/**
 * How long a Test Now run's policies stay deployed. Generous on purpose: deleting
 * a policy before the agent has deployed and run it loses the result, and on a
 * large private location the deploy alone can take minutes.
 */
const TEST_NOW_CLEAN_UP_DELAY_MINUTES = 20;
const MINUTE = 60 * 1000;

const paramsSchema = schema.object({
  packagePolicyIds: schema.maybe(schema.arrayOf(schema.string(), { maxSize: 10_000 })),
});

export const registerCleanUpTask = (
  taskManager: TaskManagerSetupContract,
  serverSetup: SyntheticsServerSetup
) => {
  taskManager.registerTaskDefinitions({
    [SYNTHETICS_SERVICE_CLEAN_UP_TASK_TYPE]: {
      title: 'Synthetics Plugin Clean Up Task',
      description:
        'Deletes the run-once package policies of a Test Now run, and daily removes leftover private-location synthetics integrations.',
      timeout: '10m',
      maxAttempts: 3,
      paramsSchema,
      createTaskRunner: ({ taskInstance }) => {
        // 9.5's RunContext has no abort signal, so cancellation is wired through `cancel`.
        const controller = new AbortController();
        return {
          // Every agent policy bump looks up package info per package policy; the cache makes that once per run.
          run: async () =>
            serverSetup.fleet.runWithCache(() =>
              runCleanUpTask(serverSetup, taskInstance, controller.signal)
            ),
          cancel: async () => controller.abort(),
        };
      },
    },
  });
};

export interface CleanUpTaskState extends Record<string, unknown> {
  /**
   * Set through the private location cleanup API. Skips the leftover scan, so missing
   * policies are not re-created either; expired Test Now policies are still removed.
   */
  leftoverCleanUpDisabled?: boolean;
}

/**
 * One-shot instances carry the package policies a Test Now run created; the
 * recurring singleton has no params and does the daily sweep. Only the opt-out
 * is kept between runs.
 */
export async function runCleanUpTask(
  server: SyntheticsServerSetup,
  taskInstance: ConcreteTaskInstance,
  signal?: AbortSignal
) {
  const soClient = server.coreStart.savedObjects.createInternalRepository();
  const esClient = server.coreStart.elasticsearch.client.asInternalUser;

  const testNowPolicyIds: string[] = taskInstance.params?.packagePolicyIds ?? [];
  if (testNowPolicyIds.length > 0) {
    // A failure throws so task manager retries it; returning no schedule keeps
    // this instance from becoming recurring.
    await deletePackagePolicies(testNowPolicyIds, soClient, esClient, server, signal);
    return { state: {} };
  }

  const leftoverCleanUpDisabled =
    (taskInstance.state as CleanUpTaskState)?.leftoverCleanUpDisabled === true;
  try {
    const expiredTestNowIds = await findExpiredTestNowPolicyIds(server, soClient);
    if (leftoverCleanUpDisabled) {
      server.logger.info(
        '[PrivateLocationCleanUpTask] Leftover private location package policy clean up is disabled, skipping it'
      );
      await deletePackagePolicies(expiredTestNowIds, soClient, esClient, server, signal);
    } else {
      const { leftoverIds, missingLocationIds, missingPolicyIdsByLocation } =
        await findLeftoverPackagePolicies(server, soClient);
      const locationsToRecreate =
        missingLocationIds.length > 0
          ? await getExistingLocations(soClient, missingLocationIds)
          : [];

      let deletableLeftoverIds = leftoverIds;
      // Create before delete: if a location is missing expected new-format policies,
      // schedule sync first and defer leftover removal on those locations' agent policies
      // (and any legacy policies matching the missing expected ids, even on a previous
      // agent policy) until replacements exist, while still cleaning up healthy locations.
      if (locationsToRecreate.length > 0) {
        await runTasksForPrivateLocations({
          server,
          privateLocationIds: locationsToRecreate.map(({ id }) => id),
        });
        if (leftoverIds.length > 0) {
          const blockedAgentPolicyIds = new Set(
            locationsToRecreate.map(({ agentPolicyId }) => agentPolicyId)
          );
          const missingExpectedPolicyIds = locationsToRecreate.flatMap(
            ({ id }) => missingPolicyIdsByLocation[id] ?? []
          );
          const { deletableIds, deferredCount } = await partitionLeftoverPoliciesByAgentPolicy(
            leftoverIds,
            blockedAgentPolicyIds,
            server,
            soClient,
            missingExpectedPolicyIds
          );
          deletableLeftoverIds = deletableIds;
          if (deferredCount > 0) {
            server.logger.warn(
              `[PrivateLocationCleanUpTask] Deferring deletion of ${deferredCount} leftover package policies while ${locationsToRecreate.length} private location(s) are missing expected policies; scheduled sync to recreate them first`
            );
          }
        }
      }
      await deletePackagePolicies(
        [...expiredTestNowIds, ...deletableLeftoverIds],
        soClient,
        esClient,
        server,
        signal
      );
    }
  } catch (e) {
    server.logger.error(e);
  }
  // Whatever this run did not finish, the next daily scan finds again.
  return {
    state: await getCurrentState(server, taskInstance),
    schedule: { interval: DAILY_INTERVAL },
  };
}

/**
 * The opt-out can be toggled while a run is in progress, and on the resulting
 * version conflict task manager writes the returned state over the stored one.
 * Re-read it so the run does not undo the toggle with the state it started from.
 */
const getCurrentState = async (
  server: SyntheticsServerSetup,
  taskInstance: ConcreteTaskInstance
): Promise<CleanUpTaskState> => {
  let state = taskInstance.state as CleanUpTaskState;
  try {
    ({ state } = await server.pluginsStart.taskManager.get(taskInstance.id));
  } catch (error) {
    server.logger.error(
      '[PrivateLocationCleanUpTask] Failed to re-read the clean up task state, keeping the state this run started with',
      { error }
    );
  }
  return state?.leftoverCleanUpDisabled === true ? { leftoverCleanUpDisabled: true } : {};
};

/**
 * Safety net for Test Now policies whose own one-shot cleanup never ran, such as
 * those created before these runs carried their policy ids.
 */
const findExpiredTestNowPolicyIds = async (
  server: SyntheticsServerSetup,
  soClient: ReturnType<
    SyntheticsServerSetup['coreStart']['savedObjects']['createInternalRepository']
  >
) => {
  const cutoff = new Date(Date.now() - TEST_NOW_CLEAN_UP_DELAY_MINUTES * MINUTE).toISOString();
  const pages = await server.pluginsStart.fleet.packagePolicyService.fetchAllItemIds(soClient, {
    kuery: `${getFilterForTestNowRun()} and ingest-package-policies.created_at < "${cutoff}"`,
    spaceIds: ['*'],
    perPage: PACKAGE_POLICY_SCAN_PAGE_SIZE,
  });
  const ids: string[] = [];
  for await (const page of pages) {
    ids.push(...page);
  }
  return ids;
};

const getExistingLocations = async (
  soClient: ReturnType<
    SyntheticsServerSetup['coreStart']['savedObjects']['createInternalRepository']
  >,
  missingLocationIds: string[]
) => {
  const missing = new Set(missingLocationIds);
  const privateLocations = await getPrivateLocations(soClient, ALL_SPACES_ID);
  return privateLocations.filter(({ id }) => missing.has(id));
};

/** Schedules the removal of the run-once package policies a Test Now run just created. */
export const scheduleTestNowCleanUp = async (
  server: SyntheticsServerSetup,
  createdPolicies: Array<{ id: string }>
): Promise<void> => {
  if (createdPolicies.length === 0) {
    return;
  }
  try {
    await server.pluginsStart.taskManager.schedule({
      taskType: SYNTHETICS_SERVICE_CLEAN_UP_TASK_TYPE,
      params: { packagePolicyIds: createdPolicies.map(({ id }) => id) },
      state: {},
      runAt: new Date(Date.now() + TEST_NOW_CLEAN_UP_DELAY_MINUTES * MINUTE),
      scope: ['uptime'],
    });
  } catch (e) {
    server.logger.error(
      `Failed to schedule clean up of Test Now package policies [${createdPolicies
        .map(({ id }) => id)
        .join(', ')}]; the daily clean up removes them instead`,
      { error: e }
    );
  }
};

export async function ensureCleanUpTaskScheduled(server: SyntheticsServerSetup) {
  await server.pluginsStart.taskManager.ensureScheduled({
    id: SYNTHETICS_SERVICE_CLEAN_UP_TASK_ID,
    taskType: SYNTHETICS_SERVICE_CLEAN_UP_TASK_TYPE,
    schedule: { interval: DAILY_INTERVAL },
    params: {},
    state: {},
    scope: ['uptime'],
  });
}

/** Turns the daily removal of leftover private location package policies off or back on. */
export async function setLeftoverCleanUpDisabled(
  server: SyntheticsServerSetup,
  leftoverCleanUpDisabled: boolean
) {
  await ensureCleanUpTaskScheduled(server);
  const { errors } = await server.pluginsStart.taskManager.bulkUpdateState(
    [SYNTHETICS_SERVICE_CLEAN_UP_TASK_ID],
    (state) => ({ ...state, leftoverCleanUpDisabled })
  );
  // bulkUpdateState reports failures instead of throwing them
  if (errors.length > 0) {
    throw new Error(
      `Task ${SYNTHETICS_SERVICE_CLEAN_UP_TASK_ID} state could not be updated: ${errors
        .map(({ error }) => ('message' in error ? error.message : error.reason))
        .join(', ')}`
    );
  }
}

/** Runs the daily clean up now, for the private location cleanup API. */
export async function runCleanUpTaskNow(server: SyntheticsServerSetup) {
  await ensureCleanUpTaskScheduled(server);
  const result = await server.pluginsStart.taskManager.runSoon(SYNTHETICS_SERVICE_CLEAN_UP_TASK_ID);
  // A conflict resolves rather than throws, and reporting success on one would
  // leave the caller waiting on a run that was never rescheduled.
  if (result?.conflict) {
    throw new Error(
      `Task ${SYNTHETICS_SERVICE_CLEAN_UP_TASK_ID} could not be scheduled to run now due to a conflict.`
    );
  }
}
