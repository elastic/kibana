/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RelevanceResponse } from '../types';
import {
  createGateDecisionEvaluator,
  createIsIntelligenceEvaluator,
  createQualityClassEvaluator,
} from './assess_relevance_evaluators';
import { assessRelevanceDataset } from '../datasets/assess_relevance_dataset';

const relevanceOutput = (overrides: Partial<RelevanceResponse> = {}): RelevanceResponse => ({
  is_intelligence: true,
  quality_class: 'intel',
  evidence_tier: 'primary',
  needs_render: false,
  primary_links: [],
  has_original_commentary: true,
  reason: 'reason',
  ...overrides,
});

describe('createQualityClassEvaluator', () => {
  const evaluator = createQualityClassEvaluator();

  it('is not applicable when the example has no quality_class label', async () => {
    const result = await evaluator.evaluate({
      input: undefined,
      metadata: undefined,
      output: relevanceOutput({ quality_class: 'marketing' }),
      expected: { is_intelligence: true },
    });
    expect(result).toEqual({ score: null, label: 'unavailable' });
  });

  it('scores 1 when quality_class matches the label', async () => {
    const result = await evaluator.evaluate({
      input: undefined,
      metadata: undefined,
      output: relevanceOutput({ is_intelligence: false, quality_class: 'marketing' }),
      expected: { is_intelligence: false, quality_class: 'marketing' },
    });
    expect(result).toEqual({ score: 1, label: 'match' });
  });

  it('scores 0 when a product post is labelled intel', async () => {
    const result = await evaluator.evaluate({
      input: undefined,
      metadata: undefined,
      output: relevanceOutput({ is_intelligence: true, quality_class: 'intel' }),
      expected: { is_intelligence: false, quality_class: 'marketing' },
    });
    expect(result).toEqual({ score: 0, label: 'mismatch' });
  });
});

describe('createIsIntelligenceEvaluator', () => {
  it('still scores older rows that carry only is_intelligence', async () => {
    const result = await createIsIntelligenceEvaluator().evaluate({
      input: undefined,
      metadata: undefined,
      output: relevanceOutput(),
      expected: { is_intelligence: true },
    });
    expect(result.score).toBe(1);
  });
});

describe('createGateDecisionEvaluator', () => {
  const evaluator = createGateDecisionEvaluator();
  const run = (output: Partial<RelevanceResponse>, expectedIntelligence: boolean) =>
    evaluator.evaluate({
      input: undefined,
      metadata: undefined,
      output: relevanceOutput(output),
      expected: { is_intelligence: expectedIntelligence },
    });

  it('scores 1 when a kept report is expected to stay', async () => {
    expect(await run({}, true)).toEqual({ score: 1, label: 'match' });
  });

  it('scores 1 when a marketing verdict is expected to be rejected, even with is_intelligence true', async () => {
    expect(await run({ is_intelligence: true, quality_class: 'marketing' }, false)).toEqual({
      score: 1,
      label: 'match',
    });
  });

  it('scores 0 as over_rejected when real research is tagged marketing with is_intelligence true', async () => {
    expect(await run({ is_intelligence: true, quality_class: 'marketing' }, true)).toEqual({
      score: 0,
      label: 'over_rejected',
    });
  });

  it('scores 0 as let_through when a product post is tagged intel', async () => {
    expect(await run({ is_intelligence: true, quality_class: 'intel' }, false)).toEqual({
      score: 0,
      label: 'let_through',
    });
  });
});

describe('assessRelevanceDataset', () => {
  it('labels ESL product posts as marketing and the controls, including the borderline row, as intel', () => {
    const labelled = assessRelevanceDataset.filter(
      (example) => example.output?.quality_class !== undefined
    );
    expect(labelled.filter((e) => e.output?.quality_class === 'marketing')).toHaveLength(2);
    expect(labelled.filter((e) => e.output?.quality_class === 'intel')).toHaveLength(3);
  });
});
