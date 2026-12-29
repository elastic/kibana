/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import type { WorkflowsService } from '../../workflows_management_service';

type ExecutionWithExecutor = Pick<WorkflowExecutionDto, 'executedBy' | 'executedByProfile'> & {
  executedByName?: string;
};

/**
 * Attaches the profile of each execution's `executedBy` as `executedByProfile`. The lookup runs as
 * the internal user, so readers do not need `bulkGetUserProfiles`; only executors of executions
 * the caller was already allowed to read are resolved. Values that are not profile uids (for
 * example usernames) stay unresolved. A failed lookup leaves the executions unchanged.
 */
export const resolveExecutedByProfiles = async <T extends ExecutionWithExecutor>(
  { workflowsService, logger }: { workflowsService: WorkflowsService; logger: Logger },
  executions: T[],
  options?: { onlyMissingName?: boolean }
): Promise<T[]> => {
  const shouldResolve = (execution: T) =>
    Boolean(execution.executedBy) && (!options?.onlyMissingName || !execution.executedByName);
  const uids = new Set(
    executions.flatMap((execution) =>
      shouldResolve(execution) && execution.executedBy ? [execution.executedBy] : []
    )
  );
  if (uids.size === 0) {
    return executions;
  }

  try {
    const { userProfile } = await workflowsService.getCoreStart();
    const profiles = await userProfile.bulkGet({
      uids,
      dataPath: 'avatar',
    });
    const profilesByUid = new Map(profiles.map((profile) => [profile.uid, profile]));
    return executions.map((execution) => {
      const executedByProfile =
        shouldResolve(execution) && execution.executedBy
          ? profilesByUid.get(execution.executedBy)
          : undefined;
      return executedByProfile ? { ...execution, executedByProfile } : execution;
    });
  } catch (error) {
    logger.debug(`Failed to resolve execution executor profiles: ${error.message}`);
    return executions;
  }
};
