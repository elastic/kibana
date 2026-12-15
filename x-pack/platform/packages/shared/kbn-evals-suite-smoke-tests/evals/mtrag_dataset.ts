/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationDataset } from '@kbn/evals';
import mtragSubset from './fixtures/mtrag_subset.json';

export const MTRAG_SYSTEM_PROMPT =
  'You answer questions about the passages the user shares. Answer briefly, only from those passages, and say so when they do not contain the answer.';

const MTRAG_RUBRICS = [
  'The reply answers the latest question rather than an earlier one',
  'The reply only states facts supported by the shared passages',
];

const withPassages = (passages: Array<{ title: string; text: string }>, question: string): string =>
  [
    'Use these passages to answer my questions.',
    ...passages.map(({ title, text }, index) => `Passage ${index + 1}: ${title}\n${text}`),
    `Question: ${question}`,
  ].join('\n\n');

/**
 * Turns the vendored MT-RAG conversations into multi-turn examples. The passages travel with
 * the first message, each human-repaired agent turn becomes that turn's reference reply and
 * expected answer, and the final agent turn is the example's expected answer.
 */
export const buildMtragDataset = (name: string): EvaluationDataset => ({
  name,
  description:
    'Two MT-RAG conversations (three turns each) for the multi-turn smoke tests of @kbn/evals',
  examples: mtragSubset.conversations.map(({ id, passages, turns }) => {
    const turnIds = turns.map((_, index) => `${id}-t${index + 1}`);
    return {
      input: {
        turns: turns.map(({ user, agent }, index) => ({
          id: turnIds[index],
          message: index === 0 ? withPassages(passages, user) : user,
          reference_reply: agent,
        })),
      },
      output: {
        expected: turns[turns.length - 1].agent,
        rubrics: MTRAG_RUBRICS,
        turns: turns.map(({ agent }, index) => ({ id: turnIds[index], expected: agent })),
      },
      metadata: { source: 'mt-rag', conversation: id },
    };
  }),
});
