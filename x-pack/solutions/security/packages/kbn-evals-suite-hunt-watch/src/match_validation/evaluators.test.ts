/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationResult } from '@kbn/evals';
import { createMatchEvaluators } from './evaluators';
import type { MatchRun, MatchValidationExample } from './types';

const example = (id: string, output: MatchValidationExample['output']): MatchValidationExample => ({
  id,
  input: {
    attack_story: 'The web server worker spawns a shell.',
    technique: { id: 'T1053.003', name: 'Cron' },
    esql: 'FROM logs-* | LIMIT 25',
    rows: [{ id: 'row-01', fields: { 'process.command_line': 'sh -c id' } }],
    row_limit_reached: false,
  },
  output,
  metadata: { pair: 'cron', tags: [], note: '' },
});

const malicious = example('attack', {
  label: 'malicious',
  severity: { min: 'high', max: 'critical' },
  key_row_ids: ['row-01'],
  expected_outcomes: ['suspected', 'needs_review'],
});
const benign = example('routine', {
  label: 'benign',
  severity: { min: 'low', max: 'medium' },
  key_row_ids: [],
  expected_outcomes: ['needs_review'],
});

const suspectedRun = (rowIds: string[]): MatchRun => ({
  ok: true,
  verdict: 'needs_more_work',
  severity: 'high',
  reason: 'A shell under the web server.',
  row_ids: rowIds,
  latency_ms: 2000,
  attempts: 1,
  input_tokens: 1500,
  output_tokens: 100,
  outcome: {
    outcome: 'suspected',
    severity: 'high',
    reason_code: 'attack',
    verdict: 'needs_more_work',
  },
});

const failedRun: MatchRun = {
  ok: false,
  failure: 'other',
  error: 'Failed to parse.',
  latency_ms: 500,
  attempts: 1,
  outcome: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
};

const evaluateCase = async (
  { id, input, output, metadata }: MatchValidationExample,
  runs: MatchRun[]
): Promise<Record<string, EvaluationResult>> =>
  Object.fromEntries(
    await Promise.all(
      createMatchEvaluators().map(async ({ name, evaluate }) => [
        name,
        await evaluate({ input, output: { case_id: id, runs }, expected: output, metadata }),
      ])
    )
  );

describe('createMatchEvaluators', () => {
  it('scores a malicious case on the catch, the outcome, the call and the key row', async () => {
    const scores = await evaluateCase(malicious, [suspectedRun(['row-01']), failedRun]);

    expect(scores).toMatchObject({
      'Correct Verdict': { score: 0.5 },
      'Malicious Caught': { score: 0.5 },
      'Benign Escalated': { score: null, label: 'N/A' },
      'Outcome Allowed': { score: 1 },
      'Call Succeeded': { score: 0.5 },
      'Key Row Cited': { score: 0.5 },
      'Latency (ms)': { score: 2000 },
    });
  });

  it('scores a suspected run on a benign case as an outcome the case does not allow', async () => {
    const scores = await evaluateCase(benign, [suspectedRun([])]);

    expect(scores).toMatchObject({
      'Benign Escalated': { score: 1 },
      'Outcome Allowed': { score: 0 },
      'Malicious Caught': { score: null, label: 'N/A' },
      'Key Row Cited': { score: null, label: 'N/A' },
    });
  });

  it('reports MISSING when a case has no runs', async () => {
    const scores = await evaluateCase(malicious, []);

    expect(scores['Correct Verdict']).toEqual({ score: null, label: 'MISSING' });
    expect(scores['Outcome Allowed']).toEqual({ score: null, label: 'MISSING' });
  });
});
