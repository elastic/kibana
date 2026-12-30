/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serverUnavailable } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { KibanaRequest } from '@kbn/core/server';
import { ExecutionStatus } from '@kbn/workflows';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { getWorkflowsManagementUnavailableMessage } from '../error_messages';
import { mapRunStatus } from './map_run_status';
import type { AutomationRunStatus } from './map_run_status';
import { getTriggerRunOutcomes } from './trigger_run_outcomes';
import {
  EXECUTION_ID_CHUNK_SIZE,
  findUnsuccessfulInvestigationExecutions,
} from './investigation_run_outcome';
import { createNightshiftInvestigationsServerRoute } from '../create_server_route';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';

type WorkflowsManagement = WorkflowsServerPluginSetup['management'];

type RunCounts = Record<AutomationRunStatus, number>;

/** How many of the given dispatch runs completed within the time range. */
const countCompletedRuns = async ({
  management,
  workflowId,
  runIds,
  startedAfter,
  startedBefore,
  request,
  spaceId,
}: {
  management: WorkflowsManagement;
  workflowId: string;
  runIds: string[];
  startedAfter?: string;
  startedBefore?: string;
  request: KibanaRequest;
  spaceId: string;
}): Promise<number> => {
  let completed = 0;
  for (let i = 0; i < runIds.length; i += EXECUTION_ID_CHUNK_SIZE) {
    const chunkCounts = await management.getWorkflowExecutionStatusCounts(
      {
        workflowIds: [workflowId],
        executionIds: runIds.slice(i, i + EXECUTION_ID_CHUNK_SIZE),
        startedAfter,
        startedBefore,
        request,
      },
      spaceId
    );
    completed += chunkCounts[workflowId]?.[ExecutionStatus.COMPLETED] ?? 0;
  }
  return completed;
};

const emptyCounts = (): RunCounts => ({ succeeded: 0, running: 0, failed: 0, skipped: 0 });

export const getAutomationsRunCountsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/automations/run_counts',
  options: {
    access: 'internal',
    summary: 'Count automation runs by status',
    description:
      'Returns the exact number of runs per status for each requested automation, within an optional start time range.',
  },
  security: {
    authz: { requiredPrivileges: ['read_nightshift'] },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({
        ids: z.array(z.string().min(1).max(512)).min(1).max(100),
        startedAfter: z.string().max(64).optional(),
        startedBefore: z.string().max(64).optional(),
      }),
    })
  ),
  handler: async ({
    request,
    params,
    getAutomationsSoClient,
    getWorkflowsManagement,
    context,
    logger,
  }) => {
    const workflowsManagement = getWorkflowsManagement();
    if (!workflowsManagement) {
      throw serverUnavailable(getWorkflowsManagementUnavailableMessage());
    }

    const { ids, startedAfter, startedBefore } = params.body;
    const spaceId =
      (await context.core).savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;
    const soClient = getAutomationsSoClient(request, spaceId);

    const { saved_objects: automations } = await soClient.bulkGet<NightshiftAutomationAttributes>(
      ids.map((id) => ({ type: NIGHTSHIFT_AUTOMATION_SO_TYPE, id }))
    );
    const workflowIdByAutomationId = new Map(
      automations.flatMap((automation) =>
        'attributes' in automation && automation.attributes.workflowId
          ? [[automation.id, automation.attributes.workflowId] as const]
          : []
      )
    );

    const countsByWorkflowId =
      await workflowsManagement.management.getWorkflowExecutionStatusCounts(
        {
          workflowIds: [...new Set(workflowIdByAutomationId.values())],
          startedAfter,
          startedBefore,
          request,
        },
        spaceId
      );

    const counts = Object.fromEntries(
      await Promise.all(
        ids.map(async (id): Promise<[string, RunCounts]> => {
          const runCounts = emptyCounts();
          const workflowId = workflowIdByAutomationId.get(id);
          if (!workflowId) return [id, runCounts];
          const statusCounts = countsByWorkflowId[workflowId] || {};
          for (const status of Object.values(ExecutionStatus)) {
            runCounts[mapRunStatus(status)] += statusCounts[status] ?? 0;
          }
          if (runCounts.succeeded === 0) return [id, runCounts];
          const { skippedRunIds, investigationExecutionIds } = await getTriggerRunOutcomes({
            management: workflowsManagement.management,
            workflowId,
            startedAfter,
            request,
            spaceId,
          });
          const countCompleted = (runIds: string[]) =>
            countCompletedRuns({
              management: workflowsManagement.management,
              workflowId,
              runIds,
              startedAfter,
              startedBefore,
              request,
              spaceId,
            });
          const skipped = await countCompleted(skippedRunIds);
          runCounts.succeeded -= skipped;
          runCounts.skipped += skipped;

          // The dispatch run only starts the investigation and finishes, so it counts as
          // succeeded even when the investigation it started did not finish. When that cannot be
          // read, the runs stay counted as succeeded, as in the run list.
          const unsuccessful = await findUnsuccessfulInvestigationExecutions({
            management: workflowsManagement.management,
            executionIds: [...investigationExecutionIds.values()],
            request,
            spaceId,
          }).catch((error) => {
            logger.debug(`Failed to read automation run investigation outcomes: ${error.message}`);
            return new Map<string, ExecutionStatus>();
          });
          const investigationFailed = await countCompleted(
            [...investigationExecutionIds].flatMap(([runId, executionId]) =>
              unsuccessful.has(executionId) ? [runId] : []
            )
          );
          runCounts.succeeded -= investigationFailed;
          runCounts.failed += investigationFailed;
          return [id, runCounts];
        })
      )
    );

    return { counts };
  },
});
