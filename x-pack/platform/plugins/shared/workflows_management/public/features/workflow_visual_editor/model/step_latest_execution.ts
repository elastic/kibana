/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowApi } from '@kbn/workflows-ui';

/**
 * The newest run of a step, with its output. The reference tree and the chip hover both read it,
 * through the same query key and request, so the output (which can be megabytes) is fetched once.
 */
export const stepLatestExecutionKey = (
  workflowId: string | undefined,
  stepName: string | undefined
) => ['workflows', workflowId, 'step-executions', stepName, 'latest-execution'] as const;

/** How long a step's newest run counts as current: coming back to the tab does not fetch it again. */
export const STEP_LATEST_EXECUTION_STALE_TIME_MS = 30_000;

export const fetchStepLatestExecution = (
  api: WorkflowApi,
  workflowId: string | undefined,
  stepName: string | undefined
) =>
  api.getWorkflowStepExecutions(workflowId ?? '', {
    stepId: stepName,
    size: 1,
    includeOutput: true,
  });
