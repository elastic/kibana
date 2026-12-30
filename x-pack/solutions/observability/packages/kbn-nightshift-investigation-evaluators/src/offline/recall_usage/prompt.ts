/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrompt } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';
import recallUsageSystemText from './system_prompt.text';
import recallUsageUserText from './user_prompt.text';

export const WIKI_INFLUENCE_TYPES = ['none', 'confirmatory', 'redirected'] as const;

export const RecallUsageJudgePrompt = createPrompt({
  name: 'nightshift_recall_usage_judge',
  description:
    'wiki_changed_direction / memories_cited_in_answer judge: did wiki files change the investigation direction, and which memories does the final report cite.',
  input: lazySchema(() =>
    z.object({
      question: z.string(),
      wikiReads: z.string(),
      memoryReads: z.string(),
      answer: z.string(),
      evidence: z.string(),
      trajectory: z.string(),
    })
  ),
})
  .version({
    system: { mustache: { template: recallUsageSystemText } },
    template: { mustache: { template: recallUsageUserText } },
    tools: {
      score: {
        description: 'Return the wiki influence and the memories the final report cites.',
        schema: {
          type: 'object',
          properties: {
            wiki_influence: {
              type: 'string',
              enum: WIKI_INFLUENCE_TYPES as unknown as string[],
              description: 'How the wiki files affected the investigation direction.',
            },
            wiki_reasoning: {
              type: 'string',
              description: 'One or two sentences citing the steps before and after the wiki read.',
            },
            memories_cited: {
              type: 'array',
              items: { type: 'string' },
              description: 'Paths of the memory files the final report relies on or cites.',
            },
            memories_reasoning: {
              type: 'string',
              description: 'One or two sentences on what in the report comes from which memory.',
            },
          },
          required: ['wiki_influence', 'wiki_reasoning', 'memories_cited', 'memories_reasoning'],
        },
      },
    },
  } as const)
  .get();
