/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrompt } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';
import { withIdentifierRule } from '../../utils/with_identifier_rule';
import systemPromptText from './system_prompt.text';
import { FAILURE_CAUSES } from './failure_causes';

export const TOOL_CALL_HEALTH_TOOL_NAME = 'score_tool_call_health';

/** The longest summary the model is asked for; the judge trims longer ones. */
export const MAX_SUMMARY_CHARS = 200;

export const toolCallHealthOutputSchema = lazySchema(() => {
  const failureCauseSchema = z.object({
    call: z.number(),
    cause: z.string(),
    subject: z.string().nullish(),
  });
  return z.object({
    failed_calls: z.array(z.number()),
    failed_summary: z.string().optional(),
    // Lenient: a malformed entry is dropped here and an unknown cause by the judge, since failing
    // the whole output would also lose the failed and empty counts.
    failure_causes: z
      .unknown()
      .transform((entries) =>
        (Array.isArray(entries) ? entries : []).flatMap((entry) => {
          const parsed = failureCauseSchema.safeParse(entry);
          return parsed.success ? [parsed.data] : [];
        })
      )
      .optional(),
    empty_calls: z.array(z.number()),
    empty_summary: z.string().optional(),
  });
});

export type ToolCallHealthOutput = z.infer<typeof toolCallHealthOutputSchema>;

const callNumbersSchema = {
  type: 'array',
  items: { type: 'number' },
} as const;

const summarySchema = {
  type: 'string',
  maxLength: MAX_SUMMARY_CHARS,
} as const;

export const toolCallHealthPrompt = createPrompt({
  name: 'nightshift_tool_call_health',
  description:
    'Finds the tool calls of a nightshift investigation that failed or returned no data, including "successful" calls that did not achieve their purpose',
  input: lazySchema(() =>
    z.object({
      question: z.string(),
      toolCalls: z.string(),
    })
  ),
})
  .version({
    system: {
      mustache: {
        template: withIdentifierRule(systemPromptText),
      },
    },
    template: {
      mustache: {
        template: [
          '## Question (context only)',
          '{{{question}}}',
          '',
          '## Tool calls (everything the agent called, in order)',
          '{{{toolCalls}}}',
          '',
          'List the failed and the no-data calls, then call the `score_tool_call_health` tool.',
        ].join('\n'),
      },
    },
    tools: {
      [TOOL_CALL_HEALTH_TOOL_NAME]: {
        description: 'Return the failed and the no-data tool calls.',
        schema: {
          type: 'object',
          properties: {
            failed_calls: {
              ...callNumbersSchema,
              description: 'Numbers of the calls that failed to do what the agent intended.',
            },
            failed_summary: {
              ...summarySchema,
              description: `Why the most important failed calls failed, naming them by number, in at most ${MAX_SUMMARY_CHARS} characters. Empty when none failed.`,
            },
            failure_causes: {
              type: 'array',
              description: 'The cause of each failed call, one entry per call in failed_calls.',
              items: {
                type: 'object',
                properties: {
                  call: { type: 'number', description: 'The failed call number.' },
                  cause: { type: 'string', enum: [...FAILURE_CAUSES] },
                  subject: {
                    type: 'string',
                    description:
                      'The one literal name to blame, copied exactly from the call: a variable (without `$`), command, path, or the word a query parser stopped at. Omit when no single name is to blame or the remote service refused the call.',
                  },
                },
                required: ['call', 'cause'],
              },
            },
            empty_calls: {
              ...callNumbersSchema,
              description: 'Numbers of the calls that ran correctly but returned no data.',
            },
            empty_summary: {
              ...summarySchema,
              description: `Which no-data calls matter most and what they were looking for, naming them by number, in at most ${MAX_SUMMARY_CHARS} characters. Empty when none came back empty.`,
            },
          },
          required: [
            'failed_calls',
            'failed_summary',
            'failure_causes',
            'empty_calls',
            'empty_summary',
          ],
        },
      },
    },
  } as const)
  .get();
