/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { isTopLevelWorkflowExecution } from '@kbn/workflows';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  CHECK_WORKER_DEPENDENCIES_STEP_ID,
  checkWorkerDependenciesStepCommonDefinition,
  type CheckWorkerDependenciesStepInput,
  type CheckWorkerDependenciesStepOutput,
  type WorkerTurnOffOutcome,
} from '../../../common/step_types/check_worker_dependencies';
import { ALERTZERO_MANAGED_WORKFLOW_OWNER_ID } from '../../../common/constants';
import { workerName } from '../../../common/worker_names';
import { describeError } from '../../lib/describe_error';
import type {
  WorkerDependencyEvaluation,
  WorkerDependencyId,
} from '../../managed_workflows/worker_dependencies';
import { getRequiredDependencies } from '../../managed_workflows/worker_dependencies';
import type { RegisteredWorkerId } from '../../managed_workflows/worker_registry';
import type { WorkflowExecutionReader } from '../report_worker_outcome/report_worker_outcome_step';

export interface CheckWorkerDependenciesStepDeps {
  /** One evaluation per run: each dependency is read at most once and nothing outlives the run. */
  createEvaluation: (spaceId: string) => WorkerDependencyEvaluation;
  /** AlertZero's owner-bound managed workflows client, once start has resolved it. */
  getManagedWorkflows: () => Promise<
    Pick<PluginScopedManagedWorkflowsApi, 'disable' | 'getWorkflowStatus'> | undefined
  >;
  getWorkflowsManagement: () => WorkflowExecutionReader | undefined;
  logger: Logger;
}

type PersistedExecution = Pick<
  WorkflowExecutionDto,
  | 'id'
  | 'isTestRun'
  | 'managed'
  | 'managedBy'
  | 'originManagedWorkflowId'
  | 'spaceId'
  | 'triggeredBy'
  | 'workflowId'
>;

interface Target {
  spaceId: string;
  workerId: RegisteredWorkerId;
}

const DEPENDENCY_SETUP_HINTS: Record<WorkerDependencyId, () => string> = {
  context_engine: () =>
    i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.contextEngineHint', {
      defaultMessage:
        'Context Engine is off in this space. Turn on `contextEngine:enabled` in Advanced Settings.',
    }),
  elastic_defend: () =>
    i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.elasticDefendHint', {
      defaultMessage:
        'Elastic Defend is not installed in this space. Add its integration in Fleet.',
    }),
};

const TURN_OFF_SENTENCES: Record<WorkerTurnOffOutcome, () => string> = {
  turned_off: () =>
    i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.turnedOff', {
      defaultMessage: 'The worker was turned off.',
    }),
  already_off: () =>
    i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.alreadyOff', {
      defaultMessage: 'The worker is already off.',
    }),
  target_unavailable: () =>
    i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.targetUnavailable', {
      defaultMessage:
        'The worker could not be turned off because its workflow was not found or is no longer managed.',
    }),
  write_failed: () =>
    i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.writeFailed', {
      defaultMessage: 'Turning the worker off failed; the next scheduled run will try again.',
    }),
};

const buildMessage = (
  workerId: string,
  missing: readonly WorkerDependencyId[],
  turnOff: WorkerTurnOffOutcome
): string => {
  const sentences = [
    i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.missing', {
      defaultMessage: '{workerName} needs a dependency that is missing.',
      values: { workerName: workerName(workerId) },
    }),
    ...missing.map((id) => DEPENDENCY_SETUP_HINTS[id]()),
    TURN_OFF_SENTENCES[turnOff](),
  ];
  if (turnOff === 'turned_off' || turnOff === 'already_off') {
    sentences.push(
      i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.turnBackOn', {
        defaultMessage: 'After setting up the missing dependencies, turn the worker back on.',
      })
    );
  }
  return sentences.join(' ');
};

/** The Worker comes from the persisted execution, never the input; returns the target or why it refuses. */
const resolveTarget = (
  persisted: PersistedExecution | null,
  executionId: string,
  spaceId: string,
  assertedWorkerId: string | undefined
): Target | string => {
  if (!persisted || persisted.id !== executionId || persisted.spaceId !== spaceId) {
    return 'the persisted execution could not be read';
  }
  if (persisted.isTestRun) {
    return 'it is a test run';
  }
  if (!persisted.managed || persisted.managedBy !== ALERTZERO_MANAGED_WORKFLOW_OWNER_ID) {
    return 'the workflow is not managed by AlertZero';
  }
  if (!isTopLevelWorkflowExecution(persisted)) {
    return 'it is a child workflow run';
  }
  const workerId = persisted.originManagedWorkflowId;
  if (!workerId || getRequiredDependencies(workerId).length === 0) {
    return 'the workflow is not a Worker with required dependencies';
  }
  if (persisted.workflowId !== `${workerId}-${spaceId}`) {
    return 'the workflow is not the Worker per-space workflow of this space';
  }
  if (assertedWorkerId !== undefined && assertedWorkerId !== workerId) {
    return 'worker_id does not match the running Worker';
  }
  return { spaceId, workerId: workerId as RegisteredWorkerId };
};

const turnOffWorker = async (
  { getManagedWorkflows, logger }: CheckWorkerDependenciesStepDeps,
  { spaceId, workerId }: Target
): Promise<WorkerTurnOffOutcome> => {
  const options = { spaceId, workflowIdSuffix: spaceId };
  const workflowId = `${workerId}-${spaceId}`;
  const logFailure = (detail: string): void =>
    logger.error(
      `Could not turn off Worker workflow "${workflowId}" in space "${spaceId}": ${detail}`
    );
  try {
    const managedWorkflows = await getManagedWorkflows();
    if (!managedWorkflows) {
      logFailure('managed workflows are unavailable');
      return 'write_failed';
    }
    if (await managedWorkflows.disable(workerId, options)) {
      return 'turned_off';
    }
    // `false` is ambiguous (already off, gone, not managed, or unavailable), so read the status.
    const report = await managedWorkflows.getWorkflowStatus(workerId, options);
    const status = report?.status;
    if (status === 'disabled') {
      return 'already_off';
    }
    if (status === 'missing' || status === 'not_managed') {
      logFailure(`its status is "${status}"`);
      return 'target_unavailable';
    }
    logFailure(`disable changed nothing and its status is "${status}"`);
    return 'write_failed';
  } catch (error) {
    logFailure(describeError(error));
    return 'write_failed';
  }
};

const refuse = (logger: Logger, reason: string) => {
  logger.warn(`${CHECK_WORKER_DEPENDENCIES_STEP_ID} refused (step_not_authorized): ${reason}`);
  return { error: new Error('step_not_authorized') };
};

const run = async (
  deps: CheckWorkerDependenciesStepDeps,
  {
    contextManager,
    input,
  }: Pick<StepHandlerContext, 'contextManager'> & { input: CheckWorkerDependenciesStepInput }
): Promise<{ output: CheckWorkerDependenciesStepOutput } | { error: Error }> => {
  const { logger } = deps;
  const { execution, workflow } = contextManager.getContext();
  if (execution.isTestRun) {
    return refuse(logger, 'it is a test run');
  }
  const management = deps.getWorkflowsManagement();
  if (!management) {
    return refuse(logger, 'the persisted execution could not be read');
  }
  let persisted: PersistedExecution | null = null;
  try {
    persisted = await management.getWorkflowExecution(execution.id, workflow.spaceId, {
      omitStepExecutions: true,
      request: contextManager.getFakeRequest(),
    });
  } catch (error) {
    logger.debug(() => `Could not read execution ${execution.id}: ${describeError(error)}`);
  }
  const target = resolveTarget(persisted, execution.id, workflow.spaceId, input.worker_id);
  if (typeof target === 'string') {
    return refuse(logger, target);
  }

  // Unknown dependencies are logged by the evaluation and never block the run.
  const { missing, unknown } = await deps
    .createEvaluation(target.spaceId)
    .checkWorker(target.workerId);
  if (missing.length === 0) {
    return { output: { missing: [], unknown, message: '' } };
  }
  const turnOff = await turnOffWorker(deps, target);
  return {
    output: { missing, unknown, turnOff, message: buildMessage(target.workerId, missing, turnOff) },
  };
};

/** Turns the running Worker off when a required dependency is missing; any other run is refused. */
export const getCheckWorkerDependenciesStepDefinition = (deps: CheckWorkerDependenciesStepDeps) =>
  createServerStepDefinition({
    ...checkWorkerDependenciesStepCommonDefinition,
    handler: (context) => run(deps, context),
  });
