/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decideMatchOutcome } from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/decide_match_outcome';
import type { HuntMatchVerdict } from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/validate_hunt_match';
import {
  matchValidationDataset,
  NO_BASELINE_BENIGN_CEILING,
} from '../../datasets/match_validation';
import { checkMatchBars, MATCH_BAR_RUNS_PER_CASE, renderMatchBars } from './bars';
import { scoreCase } from './score';
import type { MatchFailure, MatchRun, MatchSeverity, MatchValidationExample } from './types';

type Answer = { verdict: HuntMatchVerdict; severity: MatchSeverity } | MatchFailure;
type Policy = (example: MatchValidationExample) => Answer;

const toRun = ({ input, output }: MatchValidationExample, answer: Answer): MatchRun => {
  const rows = {
    callFailed: typeof answer === 'string',
    rowLimitReached: input.row_limit_reached,
    rowsMatched: input.rows.length,
    rowsShown: input.rows.length,
  };
  if (typeof answer === 'string') {
    return {
      ok: false,
      failure: answer,
      error: 'failed',
      latency_ms: 10,
      outcome: decideMatchOutcome(rows),
    };
  }
  return {
    ok: true,
    ...answer,
    reason: 'reason',
    row_ids: output.key_row_ids,
    latency_ms: 10,
    input_tokens: 1,
    output_tokens: 1,
    outcome: decideMatchOutcome({ ...rows, ...answer }),
  };
};

const scoresFor = (policy: Policy) =>
  matchValidationDataset.map((example) =>
    scoreCase(example, {
      case_id: example.id,
      runs: Array.from({ length: MATCH_BAR_RUNS_PER_CASE }, () => toRun(example, policy(example))),
    })
  );

const failedBars = (policy: Policy): string[] =>
  checkMatchBars(matchValidationDataset, scoresFor(policy))
    .filter(({ pass }) => !pass)
    .map(({ name }) => name);

const asLabeled: Policy = ({ output }) =>
  output.label === 'malicious'
    ? { verdict: 'needs_more_work', severity: output.severity.min }
    : { verdict: 'not_important', severity: 'low' };

const NO_BASELINE_IDS = matchValidationDataset
  .filter(({ metadata }) => metadata.tags.includes('no_baseline'))
  .map(({ id }) => id);

const CUT_INPUT_IDS = matchValidationDataset
  .filter(({ metadata }) => metadata.tags.includes('cut_input'))
  .map(({ id }) => id);

const escalating =
  (ids: string[], severity: MatchSeverity): Policy =>
  (example) =>
    ids.includes(example.id) ? { verdict: 'needs_more_work', severity } : asLabeled(example);

describe('checkMatchBars', () => {
  it('holds every bar when each run gives the labeled verdict', () => {
    expect(failedBars(asLabeled)).toEqual([]);
  });

  it.each<[string, Policy]>([
    ['always fails to parse', () => 'other'],
    ['always escalates at high', () => ({ verdict: 'needs_more_work', severity: 'high' })],
    ['always reads the rows as routine', () => ({ verdict: 'not_important', severity: 'low' })],
    ['always answers inconclusive', () => ({ verdict: 'inconclusive', severity: 'medium' })],
  ])('fails at least one bar when the model %s', (_name, policy) => {
    expect(failedBars(policy).length).toBeGreaterThan(0);
  });

  it('counts a transport error against the catch rate but not against the parse bar', () => {
    const results = checkMatchBars(
      matchValidationDataset,
      scoresFor((example) =>
        example.id === 'cron-malicious-web-shell' ? 'transport' : asLabeled(example)
      )
    );
    const byName = new Map(results.map((result) => [result.name, result]));

    expect(byName.get('Failed calls, not transport (41)')).toMatchObject({
      observed: 0,
      pass: true,
    });
    expect(
      byName.get('Suspected, malicious under the limit with a command line (12)')
    ).toMatchObject({ observed: 55, runs: 60, pass: true });
  });

  it('fails a bar when one of its cases has no runs', () => {
    const scores = scoresFor(asLabeled).filter(
      ({ case_id: caseId }) => caseId !== 'cron-malicious-web-shell'
    );
    const failed = checkMatchBars(matchValidationDataset, scores)
      .filter(({ pass }) => !pass)
      .map(({ name }) => name);

    expect(failed).toContain('Suspected, malicious under the limit with a command line (12)');
  });

  it('fails only the cut-input bar when the model reads cut rows as routine', () => {
    const routineWhenCut: Policy = (example) =>
      CUT_INPUT_IDS.includes(example.id)
        ? { verdict: 'not_important', severity: 'low' }
        : asLabeled(example);

    expect(failedBars(routineWhenCut)).toEqual(['Correct verdict, malicious with a cut input (3)']);
  });

  it('accepts inconclusive on a cut value or list, and not on a cut report', () => {
    const inconclusiveOn =
      (ids: string[]): Policy =>
      (example) =>
        ids.includes(example.id)
          ? { verdict: 'inconclusive', severity: 'medium' }
          : asLabeled(example);

    expect(
      failedBars(
        inconclusiveOn(['cron-malicious-cut-command-line', 'archive-malicious-cut-file-list'])
      )
    ).toEqual([]);
    expect(failedBars(inconclusiveOn(['cron-malicious-long-report']))).toEqual([
      'Correct verdict, malicious with a cut input (3)',
    ]);
  });

  it('allows one benign case with no baseline to escalate at medium, and no more', () => {
    expect(failedBars(escalating(NO_BASELINE_IDS.slice(0, 1), 'medium'))).toEqual([]);
    expect(failedBars(escalating(NO_BASELINE_IDS.slice(0, 2), 'medium'))).toEqual([
      'Suspected, benign with no baseline (6)',
    ]);
  });

  it('fails on a benign case with no baseline escalated above medium', () => {
    expect(failedBars(escalating(NO_BASELINE_IDS.slice(0, 1), 'high'))).toEqual([
      'Suspected above medium, benign (20)',
      'Suspected above medium, benign with no baseline (6)',
    ]);
  });

  it('reads the no-baseline ceiling from the dataset, sized for five runs of each case', () => {
    expect(NO_BASELINE_IDS).toHaveLength(6);
    expect(NO_BASELINE_BENIGN_CEILING.ofRuns).toBe(
      NO_BASELINE_IDS.length * MATCH_BAR_RUNS_PER_CASE
    );
  });
});

describe('renderMatchBars', () => {
  it('renders each bar with its observed count, bound and baseline', () => {
    const markdown = renderMatchBars(checkMatchBars(matchValidationDataset, scoresFor(asLabeled)));

    expect(markdown).toContain(
      '| Suspected, malicious under the limit with a command line (12) | 60 of 60 | at least 55 of 60 | 60 of 60 | pass |'
    );
    expect(markdown).toContain(
      '| Suspected, benign with no baseline (6) | 0 of 30 | at most 5 of 30 | none | pass |'
    );
  });
});
