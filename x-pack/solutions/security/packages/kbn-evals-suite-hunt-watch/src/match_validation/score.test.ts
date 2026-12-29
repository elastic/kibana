/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MatchOutcome } from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/decide_match_outcome';
import { renderMatchMarkdown, scoreCase, summarizeMatchRuns } from './score';
import type {
  MatchAttempt,
  MatchFailure,
  MatchRun,
  MatchValidationExample,
  MatchValidationOutput,
} from './types';

type Completed = Extract<MatchRun, { ok: true }>;
type CompletedAttempt = Extract<MatchAttempt, { ok: true }>;

const SUSPECTED_HIGH: MatchOutcome = {
  outcome: 'suspected',
  severity: 'high',
  reason_code: 'attack',
  verdict: 'needs_more_work',
};
const READ_AS_ROUTINE: MatchOutcome = {
  outcome: 'needs_review',
  severity: 'low',
  reason_code: 'read_as_routine',
  verdict: 'not_important',
};
const INCONCLUSIVE: MatchOutcome = {
  outcome: 'needs_review',
  severity: 'low',
  reason_code: 'inconclusive',
  verdict: 'inconclusive',
};
const CHECK_FAILED: MatchOutcome = {
  outcome: 'needs_review',
  severity: 'low',
  reason_code: 'check_failed',
};

const attempt = (overrides: Partial<CompletedAttempt> = {}): CompletedAttempt => ({
  ok: true,
  verdict: 'needs_more_work',
  severity: 'high',
  reason: 'A shell wrote the file.',
  row_ids: ['row-01'],
  latency_ms: 1000,
  input_tokens: 2000,
  output_tokens: 200,
  ...overrides,
});

const run = (overrides: Partial<Completed> = {}): MatchRun => ({
  ...attempt(),
  outcome: SUSPECTED_HIGH,
  ...overrides,
});

const suspectedMedium = (overrides: Partial<Completed> = {}): MatchRun =>
  run({ severity: 'medium', outcome: { ...SUSPECTED_HIGH, severity: 'medium' }, ...overrides });

const routineRun = (overrides: Partial<Completed> = {}): MatchRun =>
  run({
    verdict: 'not_important',
    severity: 'low',
    row_ids: [],
    reason: 'Looks routine.',
    outcome: READ_AS_ROUTINE,
    ...overrides,
  });

const failedRun = (failure: MatchFailure, error: string, latencyMs = 50): MatchRun => ({
  ok: false,
  failure,
  error,
  latency_ms: latencyMs,
  outcome: CHECK_FAILED,
});

const example = (
  id: string,
  output: MatchValidationExample['output']
): Pick<MatchValidationExample, 'id' | 'output' | 'metadata'> => ({
  id,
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
  severity: { min: 'low', max: 'low' },
  key_row_ids: [],
  expected_outcomes: ['needs_review'],
});

const outputOf = (caseId: string, runs: MatchRun[]): MatchValidationOutput => ({
  case_id: caseId,
  runs,
});

describe('scoreCase', () => {
  it('counts a malicious case as caught only on needs_more_work', () => {
    const score = scoreCase(
      malicious,
      outputOf('attack', [
        run(),
        run({
          verdict: 'inconclusive',
          severity: 'medium',
          row_ids: [],
          reason: 'Cannot tell.',
          outcome: INCONCLUSIVE,
        }),
        routineRun(),
      ])
    );

    expect(score.correct).toBe(1);
    expect(score.verdicts).toEqual({ needs_more_work: 1, not_important: 1, inconclusive: 1 });
    expect(score.unanimous).toBe(false);
    expect(score.severity_in_band).toBe(1);
    expect(score.key_row_cited).toBe(1);
    expect(score.sample_miss_reason).toBe('Cannot tell.');
  });

  it('counts a benign case as correct on not_important and has no key row score', () => {
    const score = scoreCase(benign, outputOf('routine', [routineRun(), routineRun()]));

    expect(score.correct).toBe(2);
    expect(score.unanimous).toBe(true);
    expect(score.severity_in_band).toBe(2);
    expect(score.key_row_cited).toBeNull();
    expect(score.sample_miss_reason).toBeUndefined();
  });

  it('counts a verdict the case also accepts as correct, and an attack verdict on a benign case still as a miss', () => {
    const sparse = example('sparse', { ...benign.output, also_correct: ['inconclusive'] });
    const inconclusiveRun = routineRun({
      verdict: 'inconclusive',
      outcome: INCONCLUSIVE,
    });

    const score = scoreCase(
      sparse,
      outputOf('sparse', [routineRun(), inconclusiveRun, suspectedMedium()])
    );

    expect({ correct: score.correct, escalated: score.verdicts.needs_more_work }).toEqual({
      correct: 2,
      escalated: 1,
    });
  });

  it('does not call runs unanimous when one failed', () => {
    const score = scoreCase(
      malicious,
      outputOf('attack', [run(), failedRun('other', 'No tool calls found in the response.')])
    );

    expect(score.failures).toEqual({ transport: 0, other: 1 });
    expect(score.unanimous).toBe(false);
    expect(score.correct).toBe(1);
    expect(score.sample_miss_reason).toBe('error: No tool calls found in the response.');
  });

  it('does not credit a citation of a row that is not a key row', () => {
    const score = scoreCase(malicious, outputOf('attack', [run({ row_ids: ['row-07'] })]));

    expect(score.key_row_cited).toBe(0);
  });

  it('counts the outcome of every run, failed calls included, against the outcomes the case allows', () => {
    const score = scoreCase(
      benign,
      outputOf('routine', [
        suspectedMedium(),
        routineRun(),
        failedRun('transport', 'Request failed with status code 503'),
      ])
    );

    expect(score.outcomes).toEqual({ suspected: 1, needs_review: 2 });
    expect(score.outcome_allowed).toBe(2);
    expect(score.suspected_severities).toEqual(['medium']);
  });

  it('splits failed calls into transport errors and other failures', () => {
    const score = scoreCase(
      malicious,
      outputOf('attack', [
        failedRun('transport', 'Request failed with status code 429'),
        failedRun('other', 'Failed to parse.'),
        run(),
      ])
    );

    expect(score.failures).toEqual({ transport: 1, other: 1 });
    expect(score.runs).toBe(3);
  });

  it('reads the verdict stats from a retried call, and the outcome and the failed calls from the first call', () => {
    const retried: MatchRun = {
      ...failedRun('transport', 'Request failed with status code 503'),
      verdict_retry: attempt({ latency_ms: 4000 }),
    };

    const score = scoreCase(malicious, outputOf('attack', [run(), retried]));

    expect({
      outcomes: score.outcomes,
      outcomeAllowed: score.outcome_allowed,
      suspectedSeverities: score.suspected_severities,
      failures: score.failures,
      verdicts: score.verdicts,
      unanimous: score.unanimous,
      severityInBand: score.severity_in_band,
      keyRowCited: score.key_row_cited,
      meanLatency: score.mean_latency_ms,
    }).toEqual({
      outcomes: { suspected: 1, needs_review: 1 },
      outcomeAllowed: 2,
      suspectedSeverities: ['high'],
      failures: { transport: 1, other: 0 },
      verdicts: { needs_more_work: 2, not_important: 0, inconclusive: 0 },
      unanimous: true,
      severityInBand: 2,
      keyRowCited: 2,
      meanLatency: 2500,
    });
  });

  it('counts runs slower than the hunt allows a call, failed or not', () => {
    const score = scoreCase(
      malicious,
      outputOf('attack', [
        run({ latency_ms: 20_001 }),
        run({ latency_ms: 20_000 }),
        failedRun('transport', 'socket hang up', 25_000),
      ])
    );

    expect(score.slow_runs).toBe(2);
  });
});

describe('summarizeMatchRuns', () => {
  const outputs = [
    outputOf('attack', [run({ latency_ms: 1000 }), routineRun({ latency_ms: 3000 })]),
    outputOf('routine', [
      suspectedMedium({ latency_ms: 2000 }),
      routineRun({ latency_ms: 2000 }),
      failedRun('other', 'Failed to parse.', 21_000),
    ]),
  ];
  const scores = [scoreCase(malicious, outputs[0]), scoreCase(benign, outputs[1])];
  const summary = summarizeMatchRuns(scores, outputs);

  it('splits escalation and catch rates by label', () => {
    expect(summary.benign).toEqual({
      cases: 1,
      runs: 3,
      escalated_runs: 1,
      inconclusive_runs: 0,
      cases_escalated_once: 1,
      suspected_runs: 1,
    });
    expect(summary.malicious).toEqual({
      cases: 1,
      runs: 2,
      caught_runs: 1,
      inconclusive_runs: 0,
      dismissed_runs: 1,
      cases_dismissed_once: 1,
      suspected_runs: 1,
    });
    expect(summary.unanimous_cases).toBe(0);
  });

  it('counts outcomes, failed calls and slow runs', () => {
    expect(summary.outcomes).toEqual({ suspected: 2, needs_review: 3 });
    expect(summary.outcome_allowed_runs).toBe(4);
    expect(summary.failures).toEqual({ transport: 0, other: 1 });
    expect(summary.slow_runs).toBe(1);
  });

  it('reports latency and tokens per completed run', () => {
    expect(summary.latency_ms).toEqual({ mean: 2000, p50: 2000, p95: 3000, max: 3000 });
    expect(summary.tokens).toEqual({ input_mean: 2000, output_mean: 200 });
  });

  it('lists every case that missed in the markdown', () => {
    const markdown = renderMatchMarkdown(summary, scores);

    expect(markdown).toContain('| Benign runs escalated (needs_more_work) | 1/3 (33%) |');
    expect(markdown).toContain('| Malicious runs caught (needs_more_work) | 1/2 (50%) |');
    expect(markdown).toContain('| Failed calls | 0 transport, 1 other |');
    expect(markdown).toContain(
      '| Runs over the 20 s call deadline (check_failed in the hunt) | 1 |'
    );
    expect(markdown).toContain('- `attack` (malicious): 1 needs_more_work, 1 not_important');
    expect(markdown).toContain(
      '- `routine` (benign): 1 needs_more_work, 1 not_important, 0 inconclusive, 1 failed (other)'
    );
  });
});
