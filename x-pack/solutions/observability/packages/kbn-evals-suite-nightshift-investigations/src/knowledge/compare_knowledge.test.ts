/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationScoreDocument } from '@kbn/evals-common';
import {
  compareKnowledge,
  formatKnowledgeComparison,
  loadKnowledgeScores,
  sliceScores,
} from './compare_knowledge';

const score = (
  experiment: string,
  caseIndex: number,
  stratum: string | undefined,
  evaluator: string,
  value: number,
  direction: 'maximize' | 'minimize'
) =>
  ({
    '@timestamp': '2026-12-11T00:00:00Z',
    experiment_id: experiment,
    example: {
      id: `example-${caseIndex}`,
      index: caseIndex,
      metadata: { case_id: `case-${caseIndex}`, ...(stratum ? { stratum } : {}) },
      dataset: { id: 'holdout-id', name: 'nightshift/customer0-holdout' },
    },
    task: { repetition_index: 0, model: { id: 'sonnet' } },
    evaluator: { name: evaluator, score: value, direction },
    metadata: { total_repetitions: 1 },
  }) as unknown as EvaluationScoreDocument;

/** Ten repeat cases that knowledge makes 40% cheaper, and ten novel cases it doesn't change. */
const runs = () => {
  const target: EvaluationScoreDocument[] = [];
  const baseline: EvaluationScoreDocument[] = [];
  for (let index = 0; index < 20; index++) {
    const stratum = index < 10 ? 'repeat' : 'novel';
    const calls = 20 + (index % 5);
    baseline.push(score('off', index, stratum, 'tool_calls_total', calls, 'minimize'));
    target.push(
      score(
        'on',
        index,
        stratum,
        'tool_calls_total',
        stratum === 'repeat' ? calls * 0.6 : calls,
        'minimize'
      )
    );
    baseline.push(score('off', index, stratum, 'goal_pass', 0.5, 'maximize'));
    target.push(score('on', index, stratum, 'goal_pass', 0.5, 'maximize'));
  }
  return { target, baseline };
};

describe('sliceScores', () => {
  it('copies each score into the whole dataset and its own slice', () => {
    const sliced = sliceScores(
      [
        score('on', 0, 'repeat', 'goal_pass', 1, 'maximize'),
        score('on', 1, undefined, 'goal_pass', 1, 'maximize'),
      ],
      'stratum'
    );
    expect(sliced.map(({ example }) => example.dataset)).toEqual([
      { id: 'holdout-id::all', name: 'all' },
      { id: 'holdout-id::repeat', name: 'repeat' },
      { id: 'holdout-id::all', name: 'all' },
      { id: 'holdout-id::unlabelled', name: 'unlabelled' },
    ]);
  });
});

describe('compareKnowledge', () => {
  it('tests each evaluator per slice, the headline evaluators and the whole dataset first', () => {
    const rows = compareKnowledge({ ...runs(), groupBy: 'stratum' });

    expect(rows.map(({ evaluator, slice, cases }) => [evaluator, slice, cases])).toEqual([
      ['goal_pass', 'all', 20],
      ['goal_pass', 'novel', 10],
      ['goal_pass', 'repeat', 10],
      ['tool_calls_total', 'all', 20],
      ['tool_calls_total', 'novel', 10],
      ['tool_calls_total', 'repeat', 10],
    ]);
    const repeat = rows.find(
      (row) => row.evaluator === 'tool_calls_total' && row.slice === 'repeat'
    );
    expect(repeat?.relativeChange).toBeCloseTo(-0.4);
    expect(repeat?.verdict).toBe('better');
    expect(
      rows.find((row) => row.slice === 'novel' && row.evaluator === 'tool_calls_total')
    ).toMatchObject({
      relativeChange: 0,
      verdict: 'no clear change',
    });
  });

  it('rejects different holdouts instead of silently scoring the intersection', () => {
    const { target, baseline } = runs();
    expect(() =>
      compareKnowledge({
        target: target.filter(({ example }) => example.index !== 0),
        baseline,
        groupBy: 'stratum',
      })
    ).toThrow('same holdout');
  });

  it('rejects label drift, duplicated and absent scores', () => {
    const { target, baseline } = runs();
    const compare = (docs: EvaluationScoreDocument[]) =>
      compareKnowledge({ target: docs, baseline, groupBy: 'stratum' });
    expect(() => compare(target.slice(1))).toThrow('Incomplete');
    expect(() => compare(target.concat(target[0]))).toThrow('Duplicate');
    target[0].example.metadata = { case_id: 'case-0', stratum: 'novel' };
    expect(() => compare(target)).toThrow('same holdout');
  });

  it('reports nulls and suppresses verdicts on incomplete repetitions', () => {
    const { target, baseline } = runs();
    for (const doc of target) {
      if (doc.evaluator.name === 'goal_pass' || doc.example.index === 0) doc.evaluator.score = null;
    }
    const rows = compareKnowledge({ target, baseline, groupBy: 'stratum' });
    expect(rows[0]).toMatchObject({
      total: 20,
      cases: 0,
      target: null,
      baseline: null,
      pValue: null,
    });
    expect(
      rows.find((row) => row.slice === 'repeat' && row.evaluator === 'tool_calls_total')
    ).toMatchObject({ total: 10, cases: 9, verdict: 'no clear change' });
  });

  it('computes estimated cost per repetition including cache hits before pairing', () => {
    const arm = (id: string, output: number) => {
      const input = score(id, 1, 'novel', 'uncached_input_tokens', 1000, 'minimize');
      input.evaluator.metadata = { cached_input_tokens: 2000 };
      return [input, score(id, 1, 'novel', 'output_tokens', output, 'minimize')];
    };
    const rows = compareKnowledge({
      target: arm('on', 100),
      baseline: arm('off', 200),
      groupBy: 'stratum',
      prices: { uncached: 3, cached: 1, output: 10 },
    });
    expect(rows.find(({ evaluator }) => evaluator === 'estimated_token_cost_usd')).toMatchObject({
      baseline: 0.007,
      target: 0.006,
    });
  });
});

describe('loadKnowledgeScores', () => {
  it('hydrates labels omitted by the scores API and rejects incomplete metadata', async () => {
    const { target } = runs();
    const client = {
      getExperimentScores: jest
        .fn()
        .mockResolvedValue(
          target.map((doc) => ({ ...doc, example: { ...doc.example, metadata: undefined } }))
        ),
      getExperimentDatasetExamples: jest
        .fn()
        .mockResolvedValueOnce({ examples: [{ scores: target }] })
        .mockResolvedValueOnce({ examples: [] }),
    };
    expect(await loadKnowledgeScores(client, 'on')).toEqual(target);
    expect(client.getExperimentScores).toHaveBeenCalledWith('on', undefined, {
      requireComplete: true,
    });
    await expect(loadKnowledgeScores(client, 'on')).rejects.toThrow('Incomplete');
  });
});

describe('formatKnowledgeComparison', () => {
  it('writes one table per evaluator with the run labels as columns', () => {
    const report = formatKnowledgeComparison(compareKnowledge({ ...runs(), groupBy: 'stratum' }), {
      targetLabel: 'all knowledge',
      baselineLabel: 'none',
    });
    expect(report).toContain('### tool_calls_total');
    expect(report).toContain(
      '| Slice | Cases | none | all knowledge | Change | Test | p | Holm p | Verdict |'
    );
    expect(report).toMatch(/\| repeat \| 10\/10 \| 22\.00 \| 13\.20 \| -40% \| .* \| better \|/);
  });
});
