/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  TRAIL_EXECUTION_TEXT_MAX_LENGTH,
  TRAIL_NODE_UNAVAILABLE_REASONS,
} from '@kbn/alertzero-common';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import {
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { WatchWorkflowsManagementClient } from '../../services/watches/watch_workflows_management_client';
import type { ProposalCreationRecord, ReviewRecord, TrailSource } from '../build_trail';
import type { ClassifyOutput } from './classify_output';
import { parseClassifyOutput } from './classify_output';
import { isForbidden } from './error_status';

export interface ExecutionReaderDeps {
  management: WatchWorkflowsManagementClient;
  spaceId: string;
  request: KibanaRequest;
  logger: Logger;
}

export interface BatchInputs {
  ruleName?: string;
  ruleId?: string;
  confidenceFloor?: number;
  autonomy?: string;
  alertIds: string[];
}

export interface BatchRun {
  batch: TrailSource['batch'];
  inputs: BatchInputs;
}

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** The floor is a number input; a numeric string is accepted, anything else is left undefined. */
const toConfidenceFloor = (value: unknown): number | undefined => {
  const floor = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof floor === 'number' && Number.isFinite(floor) ? floor : undefined;
};

const toBatchInputs = (inputs: Record<string, unknown> | undefined): BatchInputs => ({
  ruleName: optionalString(inputs?.rule_name),
  ruleId: optionalString(inputs?.rule_id),
  confidenceFloor: toConfidenceFloor(inputs?.confidence_floor),
  autonomy: optionalString(inputs?.autonomy),
  alertIds: Array.isArray(inputs?.alert_ids)
    ? inputs.alert_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [],
});

/**
 * The batch workflow's classification step. It is a step name in the managed YAML, which has no
 * exported id, so a test pins it to the YAML.
 */
export const CLASSIFY_ALERTS_STEP_ID = 'classify_alerts';

/** Thrown by {@link readBatchRun} when the user may not read the execution. */
export class BatchExecutionForbiddenError extends Error {
  constructor(executionId: string) {
    super(`Not allowed to read workflow execution ${executionId}`);
    this.name = 'BatchExecutionForbiddenError';
  }
}

/**
 * Reads the batch execution and its inputs. `undefined` when the execution does not exist, or is
 * not a run of the triage batch workflow (a review run id is not a trail). The
 * inputs come from a separate read, and a failure there leaves them undefined (the floor stays
 * undefined, so no floor number is printed) rather than dropping the trail.
 */
export const readBatchRun = async (
  executionId: string,
  { management, spaceId, request, logger }: ExecutionReaderDeps
): Promise<BatchRun | undefined> => {
  let execution: WorkflowExecutionDto | null;
  try {
    execution = await management.getWorkflowExecution(executionId, spaceId, request);
  } catch (error) {
    if (isForbidden(error)) throw new BatchExecutionForbiddenError(executionId);
    throw error;
  }
  if (execution === null || execution.workflowId !== ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID) return undefined;

  let rawInputs: Record<string, unknown> | undefined;
  try {
    rawInputs = await management.getExecutionInputs(executionId, spaceId, request);
  } catch (error) {
    logger.warn(`Trail: could not read the inputs of execution ${executionId}: ${error}`);
  }
  const inputs = toBatchInputs(rawInputs);

  return {
    batch: {
      executionId,
      status: execution.status,
      startedAt: execution.startedAt,
      durationMs: typeof execution.duration === 'number' ? execution.duration : undefined,
      confidenceFloor: inputs.confidenceFloor,
      autonomy: inputs.autonomy,
      ruleName: inputs.ruleName,
      ruleId: inputs.ruleId,
    },
    inputs,
  };
};

/**
 * The only parts of the `classify_alerts` output a list row or the alert scan needs (which alerts a
 * run lists, and the verdict counts), so those reads stay small. Without it the whole output,
 * rationales included, is read.
 */
export const CLASSIFY_SOURCE_INCLUDES: string[] = [
  'output.verdicts.alert_id',
  'output.verdicts.classification',
  'output.missing_alert_ids',
  'output.true_positive_count',
  'output.false_positive_count',
  'output.inconclusive_count',
];

/**
 * The parsed `classify_alerts` outputs of the given batch runs, keyed by execution id, in one
 * `getStepOutputs` call. A run with no such step, or an output that is not an object, is absent.
 * `sourceIncludes` narrows what is read; omitted, the whole output is read.
 */
export const readClassifyOutputs = async (
  executionIds: string[],
  { management, spaceId, request }: ExecutionReaderDeps,
  sourceIncludes?: string[]
): Promise<Map<string, ClassifyOutput>> => {
  const parsed = new Map<string, ClassifyOutput>();
  if (executionIds.length === 0) return parsed;
  console.log('executionIds1 ', executionIds);
  const outputs = await management.getStepOutputs(
    {
      workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
      stepId: CLASSIFY_ALERTS_STEP_ID,
      workflowExecutionIds: executionIds,
      ...(sourceIncludes ? { sourceIncludes } : {}),
    },
    spaceId,
    request
  );
  for (const [executionId, output] of outputs) {
    const classified = parseClassifyOutput(output);
    if (classified) parsed.set(executionId, classified);
  }
  return parsed;
};

const boundedString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0
    ? value.slice(0, TRAIL_EXECUTION_TEXT_MAX_LENGTH)
    : undefined;

/**
 * The run that created the proposal, from the context of the review run: the parent execution,
 * recognized only when the engine says its workflow is the proposal creation workflow. Only strings
 * of a sane length are trusted; anything else means no creator, never an error.
 */
const toCreationExecutionId = (
  context: Record<string, unknown> | undefined
): string | undefined => {
  if (context?.parentWorkflowId !== ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID) return undefined;
  const parentId = context.parentWorkflowExecutionId;
  return typeof parentId === 'string' &&
    parentId.length > 0 &&
    parentId.length <= TRAIL_EXECUTION_TEXT_MAX_LENGTH
    ? parentId
    : undefined;
};

/**
 * The status of each review execution, keyed by execution id, and the run that created the
 * proposal when the review run names one. An execution that is null (missing, or not visible) or
 * whose read throws is `unavailable`: the trail still renders.
 */
export const readReviews = async (
  executionIds: string[],
  { management, spaceId, request, logger }: ExecutionReaderDeps
): Promise<Map<string, ReviewRecord>> => {
  const records = new Map<string, ReviewRecord>();

  await Promise.all(
    [...new Set(executionIds)].map(async (executionId) => {
      try {
        const execution = await management.getWorkflowExecution(executionId, spaceId, request);
        if (execution === null) {
          records.set(executionId, {
            status: 'unavailable',
            reason: TRAIL_NODE_UNAVAILABLE_REASONS.reviewNotFound,
          });
          return;
        }
        const creationExecutionId = toCreationExecutionId(execution.context);
        const workflowId = boundedString(execution.workflowId);
        records.set(executionId, {
          status: 'ok',
          executionStatus: execution.status,
          ...(workflowId === undefined ? {} : { workflowId }),
          ...(creationExecutionId === undefined ? {} : { creationExecutionId }),
        });
      } catch (error) {
        logger.warn(`Trail: could not read review execution ${executionId}: ${error}`);
        records.set(executionId, {
          status: 'unavailable',
          reason: TRAIL_NODE_UNAVAILABLE_REASONS.reviewUnreadable,
        });
      }
    })
  );
  return records;
};

/**
 * The runs that created proposals, keyed by execution id, in one read for all of them. A run the
 * read does not return (missing, or not visible to the caller) is `creation_not_found`; a read that
 * fails, forbidden or not, makes every run `creation_unreadable`, as a failed review read does:
 * the creator is a second actor on the proposal and never makes the trail fail.
 */
export const readProposalCreations = async (
  executionIds: string[],
  { management, spaceId, request, logger }: ExecutionReaderDeps
): Promise<Map<string, ProposalCreationRecord>> => {
  const records = new Map<string, ProposalCreationRecord>();
  const ids = [...new Set(executionIds)];
  if (ids.length === 0) return records;

  let executions: Awaited<ReturnType<typeof management.getExecutionsByIds>>;
  try {
    executions = await management.getExecutionsByIds(ids, spaceId, request);
  } catch (error) {
    logger.warn(
      `Trail: could not read the proposal creation executions ${ids.join(', ')}: ${error}`
    );
    for (const executionId of ids) {
      records.set(executionId, {
        status: 'unavailable',
        executionId,
        reason: TRAIL_NODE_UNAVAILABLE_REASONS.creationUnreadable,
      });
    }
    return records;
  }

  const found = new Map(executions.map((execution) => [execution.id, execution]));
  for (const executionId of ids) {
    const execution = found.get(executionId);
    records.set(
      executionId,
      execution === undefined
        ? {
            status: 'unavailable',
            executionId,
            reason: TRAIL_NODE_UNAVAILABLE_REASONS.creationNotFound,
          }
        : {
            status: 'ok',
            executionId,
            workflowId: boundedString(execution.workflowId) ?? ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
            executionStatus: execution.status,
            startedAt: optionalString(execution.startedAt),
            durationMs: typeof execution.duration === 'number' ? execution.duration : undefined,
            triggeredBy: boundedString(execution.triggeredBy),
          }
    );
  }
  return records;
};
