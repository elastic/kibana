/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RelevanceResponse } from '../types';
import {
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

  it('does not assert quality_class when the example has no label', async () => {
    const result = await evaluator.evaluate({
      input: undefined,
      metadata: undefined,
      output: relevanceOutput({ quality_class: 'marketing' }),
      expected: { is_intelligence: true },
    });
    expect(result).toEqual({ score: 1, label: 'not_asserted' });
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

describe('assessRelevanceDataset', () => {
  it('labels ESL product posts as marketing and the controls as intel', () => {
    const labelled = assessRelevanceDataset.filter(
      (example) => example.output?.quality_class !== undefined
    );
    expect(labelled.filter((e) => e.output?.quality_class === 'marketing')).toHaveLength(2);
    expect(labelled.filter((e) => e.output?.quality_class === 'intel')).toHaveLength(2);
  });
});
