/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { IntentExample } from './types';
import { createVectorDecider, voteOnExamples } from './vector';

const thresholds = { min_score: 0.75, min_margin: 0.2 };
const example = (intent: IntentExample['intent'], score: number): IntentExample => ({
  text: `${intent} ${score}`,
  intent,
  score,
});

describe('voteOnExamples', () => {
  it.each([
    [
      'a close neighbour and a wide lead',
      [example('investigate', 0.9), example('investigate', 0.8), example('ask', 0.7)],
      { intent: 'investigate', confident: true },
    ],
    [
      'a wide lead but no close neighbour',
      [example('investigate', 0.7), example('investigate', 0.65)],
      { intent: 'investigate', confident: false },
    ],
    [
      'a close neighbour but a narrow lead',
      [
        example('ask', 0.9),
        example('investigate', 0.85),
        example('ask', 0.6),
        example('investigate', 0.6),
      ],
      { intent: 'ask', confident: false },
    ],
  ])('weighs %s', (_label, examples, expected) => {
    expect(voteOnExamples(examples, thresholds)).toMatchObject(expected);
  });

  it('gives the leading intent its share of the similarity', () => {
    expect(
      voteOnExamples([example('ask', 0.9), example('investigate', 0.3)], thresholds).confidence
    ).toBeCloseTo(0.75);
  });

  it('abstains without neighbours', () => {
    expect(voteOnExamples([], thresholds)).not.toHaveProperty('intent');
  });
});

describe('createVectorDecider', () => {
  it('abstains as unavailable without searching when the examples index is not ready', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const decider = createVectorDecider({
      esClient,
      examplesIndex: { ensure: async () => false },
      config: { k: 10, ...thresholds },
    });

    const output = await decider({
      text: 'hi',
      abortSignal: new AbortController().signal,
      examples: [],
    });

    expect(output.error).toBe('unavailable');
    expect(output).not.toHaveProperty('intent');
    expect(esClient.search).not.toHaveBeenCalled();
  });
});
