/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { summarizeVariant } from './evaluators';
import type { DeciderResult, Intent, IntentRoutingTaskOutput } from './types';

const run = (
  intent: Intent,
  expected: Intent,
  {
    decidedBy = 'llm',
    latencyMs = 100,
    stages = [],
  }: { decidedBy?: 'llm' | 'fallback'; latencyMs?: number; stages?: DeciderResult[] } = {}
): { output: IntentRoutingTaskOutput; expected: Intent } => ({
  output: {
    case_id: `${intent}-${expected}`,
    strategies: ['llm'],
    decision: { intent, confidence: 0.9, decidedBy, stages, latencyMs },
  },
  expected,
});

const llmStage = (model: string): DeciderResult => ({
  decider: 'llm',
  intent: 'ask',
  confidence: 0.9,
  confident: true,
  latencyMs: 100,
  usage: { inputTokens: 1_000_000, outputTokens: 0 },
  model,
});

describe('summarizeVariant', () => {
  it('measures investigation precision and recall, and the fallback rate', () => {
    const summary = summarizeVariant(
      ['llm'],
      [
        run('investigate', 'investigate'),
        run('investigate', 'ask'),
        run('ask', 'investigate', { decidedBy: 'fallback' }),
        run('ask', 'ask'),
        { output: { case_id: 'failed', strategies: ['llm'], error: '500' }, expected: 'ask' },
      ]
    );

    expect(summary).toMatchObject({
      runs: 5,
      failed: 1,
      accuracy: 0.5,
      investigate_precision: 0.5,
      investigate_recall: 0.5,
      fallback_rate: 0.25,
    });
  });

  it('prices chat-model usage per 1k mentions, and gives no cost for an unpriced model', () => {
    const priced = summarizeVariant(
      ['llm'],
      [run('ask', 'ask', { stages: [llmStage('openai-gpt-6-luna')] })]
    );
    expect(priced.llm_cost_per_1k_usd).toBeGreaterThan(0);

    const unpriced = summarizeVariant(
      ['llm'],
      [run('ask', 'ask', { stages: [llmStage('my-local-model')] })]
    );
    expect(unpriced.llm_cost_per_1k_usd).toBeNull();
  });
});
