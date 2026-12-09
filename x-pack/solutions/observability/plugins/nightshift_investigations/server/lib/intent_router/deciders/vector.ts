/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { IntentExamplesIndex } from '../examples_index';
import { INTENT_EXAMPLES_INDEX } from '../examples_index';
import type { Decider, DeciderOutput, Intent, IntentExample } from './types';
import { INTENTS, isIntent, unavailable } from './types';

export interface VectorDeciderConfig {
  k: number;
  min_score: number;
  min_margin: number;
}

/**
 * Weighs each neighbour's intent by its similarity. `confidence` is the leading intent's share of
 * the total, and it is confident only when the closest neighbour is close enough and the lead
 * over the other intent is wide enough.
 */
export const voteOnExamples = (
  examples: IntentExample[],
  {
    min_score: minScore,
    min_margin: minMargin,
  }: Pick<VectorDeciderConfig, 'min_score' | 'min_margin'>
): DeciderOutput => {
  const totals = new Map<Intent, number>(INTENTS.map((intent) => [intent, 0]));
  for (const { intent, score } of examples) {
    totals.set(intent, (totals.get(intent) ?? 0) + score);
  }
  const sum = [...totals.values()].reduce((acc, value) => acc + value, 0);
  if (sum <= 0) {
    return { confidence: 0, confident: false, examples };
  }
  const [[intent, top], [, runnerUp]] = [...totals.entries()].sort(([, a], [, b]) => b - a);
  const confidence = top / sum;
  const margin = (top - runnerUp) / sum;
  const topScore = Math.max(...examples.map(({ score }) => score));
  return {
    intent,
    confidence,
    confident: topScore >= minScore && margin >= minMargin,
    examples,
  };
};

export const createVectorDecider =
  ({
    esClient,
    examplesIndex,
    config,
  }: {
    esClient: ElasticsearchClient;
    examplesIndex: IntentExamplesIndex;
    config: VectorDeciderConfig;
  }): Decider =>
  async ({ text, abortSignal }) => {
    if (!(await examplesIndex.ensure())) {
      return unavailable();
    }
    const response = await esClient.search<{ text?: string; intent?: string }>(
      {
        index: INTENT_EXAMPLES_INDEX,
        size: config.k,
        query: { semantic: { field: 'text', query: text } },
        _source: ['text', 'intent'],
      },
      { signal: abortSignal }
    );
    const examples = response.hits.hits.flatMap(({ _source, _score }) =>
      _source && isIntent(_source.intent) && typeof _source.text === 'string'
        ? [{ text: _source.text, intent: _source.intent, score: _score ?? 0 }]
        : []
    );
    return voteOnExamples(examples, config);
  };
