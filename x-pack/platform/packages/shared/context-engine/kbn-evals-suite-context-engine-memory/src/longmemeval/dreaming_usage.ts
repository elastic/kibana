/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { DreamingKbnClient } from './dreaming_events_task';
import type { TokenCounts } from './spend';
import { addTokens, EMPTY_TOKENS } from './spend';

const WORKFLOW_PREFIXES = [
  'dreaming',
  'transcript-dreaming',
  'transcript-dreaming-batch',
  'dreaming-batch',
  'relationships',
  'relationships-batch',
  'maintenance',
] as const;
const SPACE_HASH_LENGTH = 16;
const LIST_SIZE = 100;
const EXECUTION_HEADERS = {
  'kbn-xsrf': 'context-engine-dreaming-spike',
  'elastic-api-version': '2023-10-31',
  'x-elastic-internal-origin': 'kibana',
};

/** The ids of the managed workflows of an AI index, as Context Engine names them. */
export const managedWorkflowIds = (aiIndexId: string, spaceId: string): string[] => {
  const suffix = `${aiIndexId}-${createHash('sha256').update(spaceId).digest('hex').slice(0, SPACE_HASH_LENGTH)}`;
  return WORKFLOW_PREFIXES.map((prefix) => `system-context-engine-${prefix}-${suffix}`);
};

interface StepUsage {
  connectorId?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}

interface ExecutionBody {
  status?: string;
  usage?: StepUsage;
  stepUsage?: StepUsage[];
}

export interface DreamingUsage {
  /** Tokens by the connector the step ran with. */
  perConnector: Record<string, TokenCounts>;
  executions: number;
  executionsWithUsage: number;
}

/**
 * The tokens dreaming used for an AI index, from the usage the workflow engine records on each
 * execution. Only the batch workflows call a model, so they hold all of it, and the parents hold
 * none. Read it before dreaming is disabled, which deletes the workflows.
 */
export const collectDreamingUsage = async ({
  kbnClient,
  aiIndexId,
  spaceId = 'default',
}: {
  kbnClient: DreamingKbnClient;
  aiIndexId: string;
  spaceId?: string;
}): Promise<DreamingUsage> => {
  const executionIds = new Set<string>();
  for (const workflowId of managedWorkflowIds(aiIndexId, spaceId)) {
    const { data } = await kbnClient.request<{ results?: Array<{ id: string }> }>({
      method: 'GET',
      path: `/api/workflows/workflow/${workflowId}/executions?size=${LIST_SIZE}`,
      headers: EXECUTION_HEADERS,
    });
    for (const { id } of data.results ?? []) {
      executionIds.add(id);
    }
  }

  const perConnector: Record<string, TokenCounts> = {};
  let executionsWithUsage = 0;
  for (const id of executionIds) {
    const { data } = await kbnClient.request<ExecutionBody>({
      method: 'GET',
      path: `/api/workflows/executions/${id}?omitStepExecutions=true`,
      headers: EXECUTION_HEADERS,
    });
    const steps = data.stepUsage ?? [];
    if (steps.length > 0) {
      executionsWithUsage++;
    }
    for (const {
      connectorId = 'unknown',
      inputTokens = 0,
      outputTokens = 0,
      cachedTokens = 0,
    } of steps) {
      perConnector[connectorId] = addTokens(perConnector[connectorId] ?? EMPTY_TOKENS, {
        inputTokens,
        outputTokens,
        cachedTokens,
      });
    }
  }

  return { perConnector, executions: executionIds.size, executionsWithUsage };
};
