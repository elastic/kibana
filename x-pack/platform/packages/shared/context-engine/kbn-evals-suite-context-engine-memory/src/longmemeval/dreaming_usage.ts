/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamingKbnClient } from './dreaming_events_task';
import type { TokenCounts } from './spend';
import { addTokens, EMPTY_TOKENS } from './spend';

const LIST_SIZE = 100;
const MAX_DEPTH = 5;
const MAX_EXECUTIONS = 1_000;
const EXECUTION_HEADERS = {
  'kbn-xsrf': 'context-engine-dreaming-spike',
  'elastic-api-version': '2023-10-31',
  'x-elastic-internal-origin': 'kibana',
};
const INTERNAL_HEADERS = {
  'kbn-xsrf': 'context-engine-dreaming-spike',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};

interface StepUsage {
  connectorId?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}

interface ExecutionBody {
  stepUsage?: StepUsage[];
}

interface ChildExecution {
  executionId?: string;
}

export interface DreamingUsage {
  /** Tokens by the connector the step ran with. */
  perConnector: Record<string, TokenCounts>;
  /** Every execution found, the attached workflows' runs and the runs they started. */
  executions: number;
  executionsWithUsage: number;
}

/**
 * The tokens dreaming used for an AI index, from the usage the workflow engine records on each
 * execution. It starts from the workflows attached to the AI index, lists their executions, and
 * follows the executions they started, such as the batch workflows that make the model calls. No
 * workflow names are listed here, so a workflow that is renamed or added is still counted.
 * Read it before dreaming is disabled, which deletes the workflows.
 */
export const collectDreamingUsage = async ({
  kbnClient,
  aiIndexId,
}: {
  kbnClient: DreamingKbnClient;
  aiIndexId: string;
}): Promise<DreamingUsage> => {
  const { data: config } = await kbnClient.request<{ workflow_ids?: string[] }>({
    method: 'GET',
    path: `/internal/context_engine/ai_index/${aiIndexId}/dreaming`,
    headers: INTERNAL_HEADERS,
  });

  const visited = new Set<string>();
  let frontier: string[] = [];
  for (const workflowId of config.workflow_ids ?? []) {
    const { data } = await kbnClient.request<{ results?: Array<{ id: string }> }>({
      method: 'GET',
      path: `/api/workflows/workflow/${workflowId}/executions?size=${LIST_SIZE}`,
      headers: EXECUTION_HEADERS,
    });
    frontier.push(...(data.results ?? []).map(({ id }) => id));
  }

  const perConnector: Record<string, TokenCounts> = {};
  let executionsWithUsage = 0;
  for (let depth = 0; depth <= MAX_DEPTH && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (visited.has(id) || visited.size >= MAX_EXECUTIONS) {
        continue;
      }
      visited.add(id);

      const { data: execution } = await kbnClient.request<ExecutionBody>({
        method: 'GET',
        path: `/api/workflows/executions/${id}?omitStepExecutions=true`,
        headers: EXECUTION_HEADERS,
      });
      const steps = execution.stepUsage ?? [];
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

      const { data: children } = await kbnClient.request<ChildExecution[]>({
        method: 'GET',
        path: `/api/workflows/executions/${id}/children`,
        headers: EXECUTION_HEADERS,
      });
      next.push(...children.flatMap(({ executionId }) => (executionId ? [executionId] : [])));
    }
    frontier = next;
  }

  return { perConnector, executions: visited.size, executionsWithUsage };
};
