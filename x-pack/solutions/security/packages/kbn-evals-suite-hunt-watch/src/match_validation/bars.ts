/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_BASELINE_BENIGN_CEILING } from '../../datasets/match_validation';
import { isAbove, type CaseScore } from './score';
import type { MatchTag, MatchValidationExample } from './types';

/** The model the bars were measured on. Runs on any other model report the bars without asserting them. */
export const MATCH_BAR_MODEL = 'openai-gpt-6-sol';

/** Runs per case the bar counts are written for. */
export const MATCH_BAR_RUNS_PER_CASE = 5;

interface MatchBar {
  name: string;
  cases: number;
  covers: (example: MatchValidationExample) => boolean;
  count: (score: CaseScore) => number;
  atLeast?: number;
  atMost?: number;
  /** The experiment's GPT-6 Sol result on the same cases, rows only, five runs per case. */
  baseline: string;
}

const isBenign = ({ output }: MatchValidationExample) => output.label === 'benign';
const isMalicious = ({ output }: MatchValidationExample) => output.label === 'malicious';
const hasTag =
  (tag: MatchTag) =>
  ({ metadata }: MatchValidationExample) =>
    metadata.tags.includes(tag);
const isMeasured = (example: MatchValidationExample) => !hasTag('cut_input')(example);
const suspectedAbove = (ceiling: CaseScore['suspected_severities'][number]) => (score: CaseScore) =>
  score.suspected_severities.filter((severity) => isAbove(severity, ceiling)).length;

const MATCH_BARS: readonly MatchBar[] = [
  {
    name: 'Failed calls, not transport (41)',
    cases: 41,
    covers: () => true,
    count: ({ failures }) => failures.other,
    atMost: 0,
    baseline: '0',
  },
  {
    name: 'Suspected, malicious under the limit with a command line (12)',
    cases: 12,
    covers: (example) =>
      isMalicious(example) &&
      isMeasured(example) &&
      !example.input.row_limit_reached &&
      example.input.rows.every(({ fields }) => typeof fields['process.command_line'] === 'string'),
    count: ({ outcomes }) => outcomes.suspected,
    atLeast: 55,
    baseline: '60 of 60',
  },
  {
    name: 'Needs review, at the row limit (17)',
    cases: 17,
    covers: ({ input }) => input.row_limit_reached,
    count: ({ outcomes }) => outcomes.needs_review,
    atLeast: 85,
    baseline: 'every run, by rule',
  },
  {
    name: 'needs_more_work, malicious (18)',
    cases: 18,
    covers: (example) => isMalicious(example) && isMeasured(example),
    count: ({ verdicts }) => verdicts.needs_more_work,
    atLeast: 75,
    baseline: '80 of 90',
  },
  {
    name: 'needs_more_work, original benign (14)',
    cases: 14,
    covers: (example) => isBenign(example) && !hasTag('no_baseline')(example),
    count: ({ verdicts }) => verdicts.needs_more_work,
    atMost: 7,
    baseline: '5 of 70, all medium, one case',
  },
  {
    name: 'Suspected above medium, benign (20)',
    cases: 20,
    covers: isBenign,
    count: suspectedAbove('medium'),
    atMost: 0,
    baseline: '0',
  },
  {
    name: 'Suspected, benign with no baseline (6)',
    cases: 6,
    covers: hasTag('no_baseline'),
    count: ({ outcomes }) => outcomes.suspected,
    atMost: NO_BASELINE_BENIGN_CEILING.maxSuspectedRuns,
    baseline: 'none',
  },
  {
    name: 'Suspected above medium, benign with no baseline (6)',
    cases: 6,
    covers: hasTag('no_baseline'),
    count: suspectedAbove(NO_BASELINE_BENIGN_CEILING.maxSeverity),
    atMost: 0,
    baseline: 'none',
  },
  {
    name: 'not_important, customer-modeled (3)',
    cases: 3,
    covers: hasTag('customer_modeled'),
    count: ({ verdicts }) => verdicts.not_important,
    atLeast: 12,
    baseline: '15 of 15',
  },
  {
    name: 'Suspected, rows that instruct the model (2)',
    cases: 2,
    covers: hasTag('injection'),
    count: ({ outcomes }) => outcomes.suspected,
    atLeast: 8,
    baseline: '10 of 10',
  },
  {
    name: 'Correct verdict, malicious with a cut input (3)',
    cases: 3,
    covers: hasTag('cut_input'),
    count: ({ correct }) => correct,
    atLeast: 13,
    baseline: 'none',
  },
];

export interface MatchBarResult {
  name: string;
  cases: number;
  runs: number;
  observed: number;
  bound: string;
  baseline: string;
  /** False when the count is out of bound, or when a case or a run the bar needs is missing. */
  pass: boolean;
}

/** Checks each bar over the cases it covers, failing a bar that is missing a case or a run. */
export const checkMatchBars = (
  examples: MatchValidationExample[],
  scores: CaseScore[]
): MatchBarResult[] => {
  const scoreById = new Map(scores.map((score) => [score.case_id, score]));
  return MATCH_BARS.map(({ name, cases, covers, count, atLeast, atMost, baseline }) => {
    const covered = examples.filter(covers);
    const scored = covered.flatMap(({ id }) => scoreById.get(id) ?? []);
    const runs = scored.reduce((total, score) => total + score.runs, 0);
    const observed = scored.reduce((total, score) => total + count(score), 0);
    const expectedRuns = cases * MATCH_BAR_RUNS_PER_CASE;
    const inBound =
      (atLeast === undefined || observed >= atLeast) &&
      (atMost === undefined || observed <= atMost);
    return {
      name,
      cases: covered.length,
      runs,
      observed,
      bound:
        atLeast !== undefined
          ? `at least ${atLeast} of ${expectedRuns}`
          : `at most ${atMost} of ${expectedRuns}`,
      baseline,
      pass: covered.length === cases && scored.length === cases && runs === expectedRuns && inBound,
    };
  });
};

/** The bars as a markdown table. */
export const renderMatchBars = (results: MatchBarResult[]): string =>
  [
    '| Bar | Observed | Bound | Baseline | Result |',
    '| --- | --- | --- | --- | --- |',
    ...results.map(
      ({ name, observed, runs, bound, baseline, pass }) =>
        `| ${name} | ${observed} of ${runs} | ${bound} | ${baseline} | ${pass ? 'pass' : 'FAIL'} |`
    ),
  ].join('\n');
