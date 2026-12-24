/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { SKIP_REASONS } from './map_run_status';

export const TRIGGER_STEP_IDS = [
  'trigger_investigation',
  'trigger_alert_investigation',
  'trigger_investigation_alert',
  'trigger_investigation_slack',
  'follow_up_recovered_alert',
  'trigger_investigation_alert_v2',
  'follow_up_recovered_alert_v2',
];

const PAGE_SIZE = 100;

interface StepSearch {
  searchStepExecutions: (
    params: {
      workflowId: string;
      stepId: string[];
      includeOutput: boolean;
      sourceIncludes: string[];
      page: number;
      size: number;
      startedAfter?: string;
      request: KibanaRequest;
    },
    spaceId: string
  ) => Promise<{
    results: Array<{ workflowRunId: string; output?: unknown }>;
    total: number;
  }>;
}

const hasSkipReason = (output: unknown) =>
  typeof output === 'object' &&
  output !== null &&
  SKIP_REASONS.some((reason) => reason === (output as Record<string, unknown>).skip_reason);

const getInvestigationExecutionId = (output: unknown): string | undefined => {
  if (typeof output !== 'object' || output === null) return undefined;
  const executionId = (output as Record<string, unknown>).execution_id;
  return typeof executionId === 'string' && executionId.length > 0 ? executionId : undefined;
};

export interface TriggerRunOutcomes {
  /** The dispatch runs that did not start an investigation because a limit denied them. */
  skippedRunIds: string[];
  /** The investigation execution each dispatch run started, by dispatch run id. */
  investigationExecutionIds: Map<string, string>;
}

/** What the trigger steps of an automation's dispatch runs report, from one scan of them. */
export const getTriggerRunOutcomes = async ({
  management,
  workflowId,
  startedAfter,
  request,
  spaceId,
}: {
  management: StepSearch;
  workflowId: string;
  startedAfter?: string;
  request: KibanaRequest;
  spaceId: string;
}): Promise<TriggerRunOutcomes> => {
  const skippedRunIds = new Set<string>();
  const investigationExecutionIds = new Map<string, string>();
  let page = 1;
  let total = 0;
  do {
    const { results, total: stepTotal } = await management.searchStepExecutions(
      {
        workflowId,
        stepId: TRIGGER_STEP_IDS,
        includeOutput: true,
        sourceIncludes: ['workflowRunId', 'output.skip_reason', 'output.execution_id'],
        page,
        size: PAGE_SIZE,
        startedAfter,
        request,
      },
      spaceId
    );
    total = stepTotal;
    for (const { workflowRunId, output } of results) {
      if (hasSkipReason(output)) {
        skippedRunIds.add(workflowRunId);
        continue;
      }
      const executionId = getInvestigationExecutionId(output);
      if (executionId) investigationExecutionIds.set(workflowRunId, executionId);
    }
    page++;
  } while ((page - 1) * PAGE_SIZE < total);
  return { skippedRunIds: [...skippedRunIds], investigationExecutionIds };
};
