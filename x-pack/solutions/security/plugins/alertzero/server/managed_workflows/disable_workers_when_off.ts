/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import {
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
  SYSTEM_SECURITY_WORKER_IDS,
} from '@kbn/alertzero-common';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import { describeError, describeErrorKind } from '../lib/describe_error';
import type { ThreatIntelSupplyWorkflowDisabler } from '../types';

export interface DisableWorkersWhenOffDeps {
  managedWorkflows: Pick<
    PluginScopedManagedWorkflowsApi,
    'disable' | 'getWorkflowStatus' | 'listInstalledWorkflowStates'
  >;
  enumerateSpaceIds: () => Promise<readonly string[]>;
  /** Must throw, not answer `true`, when the setting cannot be read: a disabled Worker stays off. */
  isAlertZeroOff: (spaceId: string) => Promise<boolean>;
  /** Unset without security_solution, which owns the threat intel workflows. */
  disableThreatIntelSupply?: ThreatIntelSupplyWorkflowDisabler;
  logger: Logger;
  signal: AbortSignal;
}

type ManagedWorkflows = DisableWorkersWhenOffDeps['managedWorkflows'];

const getHuntStatus = (managedWorkflows: ManagedWorkflows, spaceId: string) =>
  managedWorkflows.getWorkflowStatus(SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID, {
    spaceId,
    workflowIdSuffix: spaceId,
  });

/** A failed read counts as enabled, so shared threat intel is never taken from a live Hunt. */
const isHuntEnabledInAnySpace = async (
  managedWorkflows: ManagedWorkflows,
  spaceIds: readonly string[]
): Promise<boolean> => {
  for (const spaceId of spaceIds) {
    try {
      const { installed, enabled } = await getHuntStatus(managedWorkflows, spaceId);
      if (installed && enabled) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
};

/** The listing is capped, so it can answer whether anything is installed but not where. */
const hasInstalledWorkflows = async (
  managedWorkflows: ManagedWorkflows,
  logger: Logger
): Promise<boolean> => {
  try {
    return (await managedWorkflows.listInstalledWorkflowStates()).length > 0;
  } catch (error) {
    // Expected on every pass while the license does not include Workflows, hence debug.
    logger.debug(`Could not list the installed AlertZero workflows: ${describeError(error)}`);
    return false;
  }
};

/**
 * Disables the Workers of every space whose AlertZero setting is off, and the threat intel
 * workflows that only Continuous Threat Hunt uses. Runs already in progress finish.
 *
 * Each pass starts from what is stored, so anything that fails is retried by the next one.
 */
export const disableWorkersWhenOff = async ({
  managedWorkflows,
  enumerateSpaceIds,
  isAlertZeroOff,
  disableThreatIntelSupply,
  logger,
  signal,
}: DisableWorkersWhenOffDeps): Promise<void> => {
  if (!(await hasInstalledWorkflows(managedWorkflows, logger))) return;

  const spaceIds = await enumerateSpaceIds();
  const offSpaceIds: string[] = [];

  for (const spaceId of spaceIds) {
    if (signal.aborted) return;
    try {
      if (!(await isAlertZeroOff(spaceId))) continue;
    } catch (error) {
      logger.warn(
        `Could not read the AlertZero setting in space '${spaceId}', so its Workers were left as they are: ${describeErrorKind(
          error
        )}`
      );
      continue;
    }
    offSpaceIds.push(spaceId);

    for (const workerId of SYSTEM_SECURITY_WORKER_IDS) {
      if (signal.aborted) return;
      try {
        if (await managedWorkflows.disable(workerId, { spaceId, workflowIdSuffix: spaceId })) {
          logger.info(
            `Turned off AlertZero Worker '${workerId}' because AlertZero is off in space '${spaceId}'`
          );
        }
      } catch (error) {
        logger.warn(
          `Could not turn off AlertZero Worker '${workerId}' in space '${spaceId}': ${describeErrorKind(
            error
          )}`
        );
      }
    }
  }

  if (!disableThreatIntelSupply || offSpaceIds.length === 0) return;

  const keepShared = await isHuntEnabledInAnySpace(managedWorkflows, spaceIds);
  for (const spaceId of offSpaceIds) {
    if (signal.aborted) return;
    try {
      // Without Hunt, a person turned these on by hand, and AlertZero's setting is not about them.
      if ((await getHuntStatus(managedWorkflows, spaceId)).installed) {
        await disableThreatIntelSupply({ spaceId, keepShared });
      }
    } catch (error) {
      logger.warn(
        `Could not turn off the threat intel workflows for space '${spaceId}': ${describeErrorKind(
          error
        )}`
      );
    }
  }
};
