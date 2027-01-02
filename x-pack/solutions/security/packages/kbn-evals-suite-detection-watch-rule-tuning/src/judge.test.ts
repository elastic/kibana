/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTuningQualityJudge, type JudgeFailure } from './judge';
import { assertRunMeasured } from './run_measured';

const run = async (output: Record<string, unknown>) => {
  const evaluate = jest.fn(async (_args: unknown) => ({ score: 1 }));
  const createBase = jest.fn(
    (_criteria: string[]) =>
      ({ name: 'criteria', kind: 'LLM', direction: 'maximize', evaluate }) as never
  );
  const judge = createTuningQualityJudge({
    createBase,
    onFailure: jest.fn(),
    evidenceFor: () => ({ alerts: ['host-a'] }),
  });
  const result = await judge.evaluate({
    input: { fixtureId: 'fp-overbroad-query' },
    output: output as never,
    expected: { change_type: 'query' },
    metadata: {
      fixtureId: 'fp-overbroad-query',
      expected: 'query',
      description: 'narrow the query',
    },
  });
  /** The criteria of the evaluator that was asked to judge. */
  const judged = () => createBase.mock.lastCall?.[0] ?? [];
  return { judge, evaluate, result, judged };
};

describe('TuningQuality judge input', () => {
  const proposal = {
    change_type: 'manual',
    summary: 'host-a is noisy',
    executionId: 'e',
    stepExecutions: [{ stepId: 'diagnose_rule' }],
  };

  it('shows the judge the seeded evidence and never the expected answer or fixture id', async () => {
    const { judge, evaluate } = await run(proposal);
    expect(judge.name).toBe('TuningQuality');
    const seen = JSON.stringify(evaluate.mock.calls[0][0]);
    expect(seen).toContain('host-a');
    expect(seen).toContain('host-a is noisy');
    expect(seen).not.toContain('fp-overbroad-query');
    expect(seen).not.toContain('narrow the query');
    expect(seen).not.toContain('"query"');
    expect(seen).not.toContain('stepExecutions');
  });

  it('gives no score and reports the failure when the run has no evidence', async () => {
    const onFailure = jest.fn();
    const evaluate = jest.fn();
    const judge = createTuningQualityJudge({
      createBase: () => ({ name: 'criteria', evaluate }) as never,
      evidenceFor: () => undefined,
      onFailure,
    });
    const result = await judge.evaluate({
      input: { fixtureId: 'fp-overbroad-query' },
      output: proposal as never,
      expected: {},
      metadata: {},
    });
    expect(result).toMatchObject({ score: null, label: 'judge-failed' });
    expect(onFailure).toHaveBeenCalledWith(
      expect.objectContaining({ fixtureId: 'fp-overbroad-query' })
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('asks a manual summary to justify the path against the alternatives', async () => {
    const { judged } = await run(proposal);
    expect(judged()).toHaveLength(3);
    expect(judged().join()).toContain('alternatives');
  });

  it.each(['exception', 'query', 'risk_score', 'threshold', 'schedule'])(
    'judges a %s summary on the other two criteria only',
    async (changeType) => {
      const { judged, evaluate } = await run({ ...proposal, change_type: changeType });
      expect(evaluate).toHaveBeenCalledTimes(1);
      expect(judged()).toHaveLength(2);
      expect(judged().join()).not.toContain('alternatives');
    }
  );

  it('scores a missing proposal 0 without asking the model', async () => {
    const { evaluate, result } = await run({ missingProposal: 'timed out', executionId: 'e' });
    expect(result.score).toBe(0);
    expect(result.label).toBe('no-proposal');
    expect(evaluate).not.toHaveBeenCalled();
  });
});

describe('TuningQuality judge failure', () => {
  it('reports no score, never 0, and fails the run naming the fixture and judge', async () => {
    const failures: JudgeFailure[] = [];
    const judge = createTuningQualityJudge({
      createBase: () =>
        ({
          name: 'criteria',
          kind: 'LLM',
          direction: 'maximize',
          evaluate: async () => {
            throw new Error('judge 500 for api_key=abc123secret');
          },
        }) as never,
      evidenceFor: () => ({}),
      onFailure: (failure) => failures.push(failure),
    });

    const result = await judge.evaluate({
      input: { fixtureId: 'fp-overbroad-query' },
      output: { change_type: 'query', summary: 's' } as never,
      expected: {},
      metadata: {},
    });

    expect(result.score).toBeNull();
    expect(result.explanation).toContain('[redacted]');
    expect(result.explanation).not.toContain('abc123secret');
    expect(() =>
      assertRunMeasured([{ fixtureId: 'fp-overbroad-query', change_type: 'query' }], failures)
    ).toThrow(/TuningQuality on fp-overbroad-query: judge 500/);
  });
});
