/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_MAX_RETRIES,
  DEFAULT_RECURSION_LIMIT,
  type createGenerateWorkflowGraph,
} from '@kbn/agent-builder-workflow-gen';
import { formatSubWorkflows } from '../../sub_graphs/prepare_original_workflow/helpers/resolve_sub_workflows';
import type { GraphNode } from '../../types';

export interface GetGenerateWorkflowNodeParams {
  graph: ReturnType<typeof createGenerateWorkflowGraph>;
}

/** Runs the Agent Builder generate-workflow graph and keeps its last YAML, valid or not. */
export const getGenerateWorkflowNode = ({ graph }: GetGenerateWorkflowNodeParams): GraphNode => {
  return async ({ translation_context: context, sub_workflows: subWorkflows }) => {
    const result = await graph.invoke(
      {
        nlQuery: context.nl_query,
        additionalContext: [context.additional_context, formatSubWorkflows(subWorkflows)]
          .filter(Boolean)
          .join('\n\n'),
        additionalInstructions: context.additional_instructions,
        maxRetries: DEFAULT_MAX_RETRIES,
      },
      // Same options as generateWorkflow() (generate_workflow.ts:51-55): its LLM calls stay grouped in APM/LangSmith.
      // Hitting the recursion limit throws, so the item is FAILED and retryable.
      {
        recursionLimit: DEFAULT_RECURSION_LIMIT,
        tags: ['generate_workflow'],
        metadata: { graphName: 'generate_workflow' },
      }
    );
    if (!result.yaml) {
      // A failure, not a translation result: the base runner marks the item FAILED and retry picks it up.
      throw new Error('The generator did not produce a workflow');
    }
    return {
      generated_workflow: {
        yaml: result.yaml,
        valid: result.validation?.valid ?? false,
        errors: result.validation?.errors ?? ['The workflow was not validated.'],
      },
    };
  };
};
