/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrompt } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';
import toolCallHealthSystemText from './system_prompt.text';
import toolCallHealthUserText from './user_prompt.text';

const TOOL_CALL_ISSUE_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      step: { type: 'number', description: 'The trajectory step number of the call.' },
      reason: { type: 'string', description: 'One short sentence on what went wrong.' },
    },
    required: ['step', 'reason'],
  },
} as const;

export const ToolCallHealthJudgePrompt = createPrompt({
  name: 'nightshift_tool_call_health_judge',
  description:
    'tool_calls_failed / tool_calls_empty judge: which tool calls failed or returned no data, including "successful" calls that did not achieve their purpose.',
  input: lazySchema(() =>
    z.object({
      question: z.string(),
      trajectory: z.string(),
    })
  ),
})
  .version({
    system: { mustache: { template: toolCallHealthSystemText } },
    template: { mustache: { template: toolCallHealthUserText } },
    tools: {
      score: {
        description: 'Return the failed and the no-data tool calls.',
        schema: {
          type: 'object',
          properties: {
            failed_calls: {
              ...TOOL_CALL_ISSUE_SCHEMA,
              description: 'Calls that failed to do what the agent intended.',
            },
            empty_calls: {
              ...TOOL_CALL_ISSUE_SCHEMA,
              description: 'Calls that ran correctly but returned no data.',
            },
          },
          required: ['failed_calls', 'empty_calls'],
        },
      },
    },
  } as const)
  .get();
