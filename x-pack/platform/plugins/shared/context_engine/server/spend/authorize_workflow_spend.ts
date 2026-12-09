/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type {
  AiIndexSpend,
  OtherWorkflowsSpend,
  SpendTotals,
  WorkflowSpend,
} from '../../common/spend';

const addTotals = (a: SpendTotals, b: SpendTotals): SpendTotals => ({
  tokens: {
    input_tokens: a.tokens.input_tokens + b.tokens.input_tokens,
    output_tokens: a.tokens.output_tokens + b.tokens.output_tokens,
    cached_tokens: a.tokens.cached_tokens + b.tokens.cached_tokens,
  },
  cost_usd: a.cost_usd + b.cost_usd,
  unpriced_tokens: a.unpriced_tokens + b.unpriced_tokens,
});

/**
 * Keeps the per-workflow entries the caller may read and folds the others into one total, so
 * what the caller sees still adds up to the AI index total without naming workflows they cannot
 * read. The lookup (which includes deleted workflows the caller could read) is made once for all workflows; a lookup that throws leaves none readable.
 */
export const authorizeWorkflowSpend = async (
  spend: AiIndexSpend,
  getReadableWorkflows: (workflowIds: string[]) => Promise<ReadonlyMap<string, string | undefined>>,
  logger: Logger
): Promise<{ workflows: WorkflowSpend[]; other_workflows?: OtherWorkflowsSpend }> => {
  const readable = await getReadableWorkflows(
    spend.workflows.map(({ workflow_id: id }) => id)
  ).catch((error) => {
    logger.error(
      `Reading workflows for AI index spend failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return new Map<string, string | undefined>();
  });
  const workflows: WorkflowSpend[] = [];
  let other: OtherWorkflowsSpend | undefined;
  spend.workflows.forEach((entry) => {
    if (readable.has(entry.workflow_id)) {
      const name = readable.get(entry.workflow_id);
      workflows.push(name ? { ...entry, workflow_name: name } : entry);
    } else {
      other = {
        count: (other?.count ?? 0) + 1,
        spend: other ? addTotals(other.spend, entry.spend) : entry.spend,
      };
    }
  });
  return { workflows, ...(other && { other_workflows: other }) };
};
