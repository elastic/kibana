/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import omit from 'lodash/omit';
import { v4 as generateUuid } from 'uuid';
import type {
  EsWorkflowExecution,
  ExecutionLabels,
  WorkflowExecutionEngineModel,
} from '@kbn/workflows';
import {
  ExecutionStatus,
  pickManagedWorkflowFields,
  pickTemplateOriginFields,
  pickWorkflowDocumentVersion,
} from '@kbn/workflows';
import {
  MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
  MISSING_EXECUTION_IDENTITY_MESSAGE,
  UNKNOWN_EXECUTION_IDENTITY,
} from './execution_identity';
import type { ResolvedExecutionIdentity } from './get_user';
import { normalizeEventChainVisitedWorkflowIds } from './telemetry/utils/extract_execution_metadata';
import { hasExecutionChain, toExecutionChainHop } from '../utils';
import type { WorkflowExecutionForInputRendering } from '../workflow_context_manager/build_workflow_context';

export interface BuildWorkflowExecutionDocumentParams {
  workflow: WorkflowExecutionEngineModel;
  inheritedIdentity?: EsWorkflowExecution['effectiveIdentity'];
  spaceId: string;
  context: Record<string, unknown>;
  defaultTriggeredBy: string;
  authenticatedUser: ResolvedExecutionIdentity | undefined;
  now: Date;
  /** Caller-chosen deterministic id; a fresh UUID is generated when omitted. */
  executionId?: string;
  /** Already validated and normalized labels. */
  labels?: ExecutionLabels;
  maxEventChainDepth: number;
  getConcurrencyGroupKey: (workflowExecution: WorkflowExecutionForInputRendering) => string | null;
  getRunName: (workflowExecution: WorkflowExecutionForInputRendering) => string | undefined;
}

const stampExecutionWorkflowVersion = (
  workflowExecution: WorkflowExecutionForInputRendering,
  workflow: WorkflowExecutionEngineModel
): void => {
  const { version } = pickWorkflowDocumentVersion(workflow);
  if (version !== undefined) {
    workflowExecution.version = version;
  }
};

export const buildWorkflowExecutionDocument = (
  params: BuildWorkflowExecutionDocumentParams
): WorkflowExecutionForInputRendering => {
  const {
    workflow,
    inheritedIdentity,
    spaceId,
    context,
    defaultTriggeredBy,
    authenticatedUser,
    now,
    executionId,
    labels,
    maxEventChainDepth,
    getConcurrencyGroupKey,
    getRunName,
  } = params;
  const triggeredBy = (context.triggeredBy as string | undefined) || defaultTriggeredBy;
  // Strip the context's space so property order cannot override the trusted execution space.
  const executionContext = { spaceId, ...omit(context, 'spaceId') };
  const metadata = context.metadata as Record<string, unknown> | undefined;
  const eventPayload = context.event as Record<string, unknown> | undefined;
  const hasEventChain =
    eventPayload?.eventChainDepth !== undefined ||
    eventPayload?.eventChainVisitedWorkflowIds !== undefined;
  const chainSource = hasEventChain
    ? eventPayload
    : (context.parentEventChain as Record<string, unknown> | undefined);
  let rootEventChainDepth: number | undefined;
  if (chainSource) {
    const rawDepth = chainSource.eventChainDepth;
    if (typeof rawDepth === 'number' && !Number.isNaN(rawDepth) && rawDepth >= 0) {
      rootEventChainDepth = rawDepth;
    } else if (typeof rawDepth === 'string' && rawDepth.trim() !== '') {
      const parsed = parseInt(rawDepth, 10);
      if (!Number.isNaN(parsed) && parsed >= 0) {
        rootEventChainDepth = parsed;
      }
    }
  }
  const rootVisited = normalizeEventChainVisitedWorkflowIds(
    chainSource?.eventChainVisitedWorkflowIds,
    maxEventChainDepth
  );
  const dispatchEventId =
    typeof metadata?.eventId === 'string' ? metadata.eventId.trim() || undefined : undefined;
  const missingIdentity = authenticatedUser == null;
  const id = executionId ?? generateUuid();
  const workflowExecution: WorkflowExecutionForInputRendering = {
    id,
    spaceId,
    workflowId: workflow.id,
    ...(workflow.workflowUid ? { workflowUid: workflow.workflowUid } : {}),
    ...pickManagedWorkflowFields(workflow),
    ...pickTemplateOriginFields(workflow),
    isTestRun: workflow.isTestRun,
    isEphemeral: workflow.isEphemeral,
    workflowDefinition: workflow.definition,
    yaml: workflow.yaml,
    context: executionContext,
    status: missingIdentity ? ExecutionStatus.FAILED : ExecutionStatus.PENDING,
    createdAt: now.toISOString(),
    executedBy: authenticatedUser?.executedBy ?? UNKNOWN_EXECUTION_IDENTITY,
    ...(authenticatedUser ? { executedByUser: authenticatedUser.user } : {}),
    ...(inheritedIdentity
      ? { effectiveIdentity: inheritedIdentity }
      : workflow.definition?.settings?.run_as
        ? {
            effectiveIdentity: {
              type: 'service_account' as const,
              id: workflow.definition.settings.run_as,
            },
          }
        : {}),
    triggeredBy,
    ...(missingIdentity
      ? {
          error: {
            type: MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
            message: MISSING_EXECUTION_IDENTITY_MESSAGE,
          },
          finishedAt: now.toISOString(),
        }
      : {}),
    ...(metadata ? { metadata } : {}),
    ...(labels && Object.keys(labels).length > 0 ? { labels } : {}),
    ...(rootEventChainDepth !== undefined ? { eventChainDepth: rootEventChainDepth } : {}),
    ...(rootVisited.length > 0 ? { eventChainVisitedWorkflowIds: rootVisited } : {}),
    ...(dispatchEventId ? { dispatchEventId } : {}),
    ...(hasExecutionChain(context)
      ? { executionChain: context.executionChain.map(toExecutionChainHop) }
      : {}),
  };

  stampExecutionWorkflowVersion(workflowExecution, workflow);
  workflowExecution.runName = getRunName(workflowExecution);

  const concurrencyGroupKey = getConcurrencyGroupKey(workflowExecution);
  if (concurrencyGroupKey) {
    workflowExecution.concurrencyGroupKey = concurrencyGroupKey;
  }

  return workflowExecution;
};
