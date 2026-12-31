/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serverUnavailable } from '@hapi/boom';
import { z } from '@kbn/zod/v4';
import type { ExecutionStatus } from '@kbn/workflows';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { SLACK_MESSAGE_EVENT_ID } from '@kbn/connector-specs';
import { getWorkflowsManagementUnavailableMessage } from '../error_messages';
import { MANUAL_AUTOMATION_TRIGGER_SOURCE } from '../../../common/automation_run';
import { mapRunStatus, SKIP_REASONS } from './map_run_status';
import { TRIGGER_STEP_IDS } from './trigger_run_outcomes';
import { createNightshiftInvestigationsServerRoute } from '../create_server_route';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';
import { readAutomationUsage } from '../../lib/automations/automation_budget';
import {
  findUnsuccessfulInvestigationExecutions,
  readInvestigationFailureReason,
} from './investigation_run_outcome';

const MAX_ERROR_LENGTH = 200;

export const listAutomationRunsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/automations/{id}/runs',
  options: {
    access: 'internal',
    summary: 'List automation runs',
    description:
      'Returns run history and current UTC-day dispatch usage for a nightshift automation.',
  },
  security: {
    authz: { requiredPrivileges: ['read_nightshift'] },
  },
  params: z.object({
    path: z.object({ id: z.string().min(1).max(512) }),
    query: z.object({
      page: z.coerce.number().int().min(1).optional().default(1),
      size: z.coerce.number().int().min(1).max(100).optional().default(20),
      startedAfter: z.string().max(64).optional(),
      startedBefore: z.string().max(64).optional(),
    }),
  }),
  handler: async ({
    request,
    params,
    getAutomationsSoClient,
    getWorkflowsManagement,
    getUserProfileService,
    context,
    logger,
  }) => {
    const workflowsManagement = getWorkflowsManagement();
    if (!workflowsManagement) {
      throw serverUnavailable(getWorkflowsManagementUnavailableMessage());
    }

    const spaceId =
      (await context.core).savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;
    const soClient = getAutomationsSoClient(request, spaceId);

    const so = await soClient.get<NightshiftAutomationAttributes>(
      NIGHTSHIFT_AUTOMATION_SO_TYPE,
      params.path.id
    );
    const usedToday = await readAutomationUsage(soClient, params.path.id);
    if (!so.attributes.workflowId) {
      return { runs: [], total: 0, usedToday, page: params.query.page, size: params.query.size };
    }

    const executions = await workflowsManagement.management.getWorkflowExecutions(
      {
        workflowId: so.attributes.workflowId,
        omitStepRuns: true,
        page: params.query.page,
        size: params.query.size,
        startedAfter: params.query.startedAfter,
        startedBefore: params.query.startedBefore,
        request,
      },
      spaceId
    );

    const { workflowId } = so.attributes;
    const stepExecutions = await Promise.all(
      TRIGGER_STEP_IDS.map((stepId) =>
        workflowsManagement.management.searchStepExecutions(
          {
            workflowId,
            stepId,
            workflowExecutionIds: executions.results.map(({ id }) => id),
            includeInput: true,
            includeOutput: true,
            page: 1,
            size: Math.max(executions.results.length, 1),
            sourceIncludes: ['workflowRunId', 'input', 'output'],
            request,
          },
          spaceId
        )
      )
    );
    const [
      defaultSteps,
      legacyAlertSteps,
      alertSteps,
      slackSteps,
      recoveredAlertSteps,
      alertV2Steps,
      recoveredAlertV2Steps,
    ] = stepExecutions.map(
      ({ results }) => new Map(results.map((step) => [step.workflowRunId, step]))
    );

    const dispatchRuns = executions.results.map((exec) => {
      const startedStep =
        (exec.triggeredBy === 'alerting.v1.alertStatusChanged'
          ? (alertSteps.get(exec.id) ?? legacyAlertSteps.get(exec.id))
          : exec.triggeredBy === 'alerting.alertStatusChanged'
            ? alertV2Steps.get(exec.id)
            : exec.triggeredBy === SLACK_MESSAGE_EVENT_ID
              ? slackSteps.get(exec.id)
              : undefined) ?? defaultSteps.get(exec.id);
      const recoveredStep = recoveredAlertSteps.get(exec.id) ?? recoveredAlertV2Steps.get(exec.id);
      const isRecoveryFollowUp = startedStep === undefined && recoveredStep !== undefined;
      const step = startedStep ?? recoveredStep;
      const input =
        step?.input && !Array.isArray(step.input) && typeof step.input === 'object'
          ? step.input
          : {};
      const output =
        step?.output && !Array.isArray(step.output) && typeof step.output === 'object'
          ? step.output
          : {};
      const getString = (value: unknown) => (typeof value === 'string' ? value : undefined);

      const skipReason = SKIP_REASONS.find((reason) => reason === output['skip_reason']);
      const ruleName = getString(input['rule_name']);
      const recoveredTitle = ruleName ? `Recovered: ${ruleName}` : undefined;
      const title = isRecoveryFollowUp ? recoveredTitle : getString(input['title']);

      const status = skipReason ? ('skipped' as const) : mapRunStatus(exec.status);

      return {
        id: exec.id,
        status,
        startedAt: exec.startedAt,
        finishedAt: exec.finishedAt,
        duration: exec.duration,
        triggeredBy:
          exec.triggeredBy === MANUAL_AUTOMATION_TRIGGER_SOURCE ? 'manual' : exec.triggeredBy,
        executedBy: exec.executedBy,
        runsAsServiceAccount: exec.effectiveIdentity?.type === 'service_account',
        title,
        message: getString(input['message']) ?? getString(input['instructions']),
        investigationId: getString(output['investigation_id']),
        investigationExecutionId: getString(output['execution_id']),
        skipReason: skipReason ?? null,
        dailyLimit: typeof output['daily_limit'] === 'number' ? output['daily_limit'] : undefined,
        error: status === 'failed' ? exec.error?.message.slice(0, MAX_ERROR_LENGTH) : undefined,
      };
    });

    // The dispatch run only starts the investigation and finishes, so it reads as succeeded even
    // when the investigation it started did not finish. Follow the investigation to report that.
    const unsuccessfulInvestigations = await findUnsuccessfulInvestigationExecutions({
      management: workflowsManagement.management,
      executionIds: dispatchRuns.flatMap(({ status, investigationExecutionId }) =>
        status === 'succeeded' && investigationExecutionId ? [investigationExecutionId] : []
      ),
      request,
      spaceId,
    }).catch((error) => {
      logger.debug(`Failed to read automation run investigation outcomes: ${error.message}`);
      return new Map<string, ExecutionStatus>();
    });
    const runs = await Promise.all(
      dispatchRuns.map(async (run) => {
        const { investigationExecutionId: executionId } = run;
        const investigationStatus =
          executionId === undefined ? undefined : unsuccessfulInvestigations.get(executionId);
        if (executionId === undefined || investigationStatus === undefined) {
          return run;
        }
        const reason = await readInvestigationFailureReason({
          management: workflowsManagement.management,
          executionId,
          status: investigationStatus,
          request,
          spaceId,
        });
        return { ...run, status: 'failed' as const, error: reason?.slice(0, MAX_ERROR_LENGTH) };
      })
    );

    // Resolve only executors of manual runs the caller was authorized to read.
    const profileUids = new Set(
      runs.flatMap(({ triggeredBy, executedBy }) =>
        triggeredBy === 'manual' && executedBy?.startsWith('u_') ? [executedBy] : []
      )
    );
    const displayNames = new Map<string, string>();
    if (profileUids.size > 0) {
      try {
        const userProfile = await getUserProfileService();
        const profiles = await userProfile.bulkGet({ uids: profileUids });
        for (const { uid, user } of profiles) {
          displayNames.set(uid, user.full_name?.trim() || user.email?.trim() || user.username);
        }
      } catch (error) {
        logger.debug(`Failed to resolve automation run executor profiles: ${error.message}`);
      }
    }

    return {
      runs: runs.map((run) => ({
        ...run,
        executedByDisplayName:
          run.triggeredBy === 'manual' && run.executedBy
            ? (displayNames.get(run.executedBy) ??
              (run.executedBy.startsWith('u_') || run.executedBy === 'unknown'
                ? undefined
                : run.executedBy))
            : undefined,
      })),
      total: executions.total,
      usedToday,
      page: executions.page,
      size: executions.size,
    };
  },
});
