/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withActiveInferenceSpan, ElasticGenAIAttributes } from '@kbn/inference-tracing';
import { findLastAgentStep } from './actions';
import { DEFAULT_MAX_RETRIES, DEFAULT_RECURSION_LIMIT } from './constants';
import { createGenerateWorkflowGraph } from './graph';
import type { GenerateWorkflowParams, GenerateWorkflowResponse } from './types';

export const generateWorkflow = async ({
  nlQuery,
  workflow,
  additionalContext,
  additionalInstructions,
  maxRetries = DEFAULT_MAX_RETRIES,
  model,
  logger,
  request,
  spaceId,
  workflowsApi,
}: GenerateWorkflowParams): Promise<GenerateWorkflowResponse> => {
  const graph = createGenerateWorkflowGraph({
    model,
    api: workflowsApi,
    request,
    spaceId,
    logger,
  });

  return withActiveInferenceSpan(
    'GenerateWorkflowGraph',
    {
      attributes: {
        [ElasticGenAIAttributes.InferenceSpanKind]: 'CHAIN',
      },
    },
    async () => {
      const out = await graph.invoke(
        {
          nlQuery,
          workflowDefinition: workflow,
          yaml: workflow?.yaml,
          additionalContext,
          additionalInstructions,
          maxRetries,
        },
        {
          recursionLimit: DEFAULT_RECURSION_LIMIT,
          tags: ['generate_workflow'],
          metadata: { graphName: 'generate_workflow' },
        }
      );

      if (!out.validation?.valid || !out.validation.parsedWorkflow || !out.yaml) {
        const reason = out.validation?.errors.length
          ? out.validation.errors.join('; ')
          : 'no validated workflow produced';
        throw new Error(`Could not generate workflow: ${reason}`);
      }

      // The last agent_step in the action log is the AI message that
      // exited the agent loop (no tool calls) — its text content is the
      // model's final natural-language response to surface to the caller.
      const lastAgentStep = findLastAgentStep(out.actions);
      const { unknownSources } = out.validation;
      const response =
        unknownSources.length > 0
          ? `${
              lastAgentStep?.text ?? ''
            }\n\nThese ES|QL sources do not exist on this cluster yet and were kept as written:\n${unknownSources.join(
              '\n'
            )}`
          : (lastAgentStep?.text ?? '');

      return { workflow: out.validation.parsedWorkflow, yaml: out.yaml, response };
    }
  );
};
