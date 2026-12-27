/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { Evaluator } from '@kbn/evals';
import { changeTypeAccuracy, validProposal } from '../evaluators';
import { logRunSummary, withScoreCollection, type ScoreSink } from './run_summary';

const collectingLog = (): { log: ToolingLog; lines: string[] } => {
  const lines: string[] = [];
  return {
    log: {
      info: (message: string) => lines.push(message),
      debug: jest.fn(),
      warning: jest.fn(),
    } as unknown as ToolingLog,
    lines,
  };
};

const scored = (...scores: Array<number | null>) => scores.map((score) => ({ score }));

const evaluatorNamed = (name: string, score: number | null): Evaluator => ({
  name,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async () => ({ score }),
});

describe('withScoreCollection', () => {
  it('is transparent — it returns each evaluator result unchanged', async () => {
    const sink: ScoreSink = new Map();
    const [first] = withScoreCollection([evaluatorNamed('ChangeTypeAccuracy', 1)], sink);
    await expect(first.evaluate({} as never)).resolves.toEqual({ score: 1 });
    expect(sink.get('ChangeTypeAccuracy')).toEqual([{ score: 1 }]);
  });

  it('preserves the evaluator list shape so the run reports the same evaluators', () => {
    const sink: ScoreSink = new Map();
    const originals = [evaluatorNamed('A', 1), evaluatorNamed('B', 0)];
    const wrapped = withScoreCollection(originals, sink);
    expect(wrapped.map((e) => e.name)).toEqual(['A', 'B']);
    expect(wrapped.map((e) => e.kind)).toEqual(['CODE', 'CODE']);
    expect(wrapped.map((e) => e.direction)).toEqual(['maximize', 'maximize']);
  });

  it('records an N/A score as null, so it is counted separately from a 0', async () => {
    const sink: ScoreSink = new Map();
    const [naEvaluator] = withScoreCollection([evaluatorNamed('ToolRouting', null)], sink);
    await naEvaluator.evaluate({} as never);
    expect(sink.get('ToolRouting')).toEqual([{ score: null }]);
  });
});

describe('logRunSummary', () => {
  it('labels a saturated evaluator differently from a discriminating one', () => {
    // The contract this pins: a structural evaluator pinned at 1.0 (ValidProposal is
    // expected to saturate — its job is schema conformance, not discrimination) must be
    // reported, never averaged into a pass/fail claim, and the run log must say so.
    const sink: ScoreSink = new Map([
      ['ChangeTypeAccuracy', scored(1, 0, 1, 1, 0, 1)],
      ['ValidProposal', scored(1, 1, 1, 1, 1, 1)],
    ]);
    const { log, lines } = collectingLog();

    logRunSummary({ sink, datasetName: 'security: rule-tuning-workflow-decision', log });

    const accuracy = lines.find((line) => line.includes('ChangeTypeAccuracy'));
    const proposal = lines.find((line) => line.includes('ValidProposal'));
    expect(accuracy).toBeDefined();
    expect(proposal).toBeDefined();

    expect(accuracy).toContain('mean 0.667');
    expect(accuracy).toContain('(n=6, 6 scores)');
    expect(accuracy).not.toContain('SATURATED');

    expect(proposal).toContain('SATURATED(no signal)');
    expect(proposal).not.toContain('ChangeTypeAccuracy');
  });

  it('reports an all-N/A evaluator as unmeasured rather than as a zero', () => {
    const sink: ScoreSink = new Map([['ToolRouting', scored(null, null)]]);
    const { log, lines } = collectingLog();

    logRunSummary({ sink, datasetName: 'd', log });

    expect(lines[0]).toContain('mean n/a');
    expect(lines[0]).toContain('N/A×2');
    expect(lines[0]).toContain('UNMEASURED');
  });

  it('flags a single observation as carrying no resolvable interval', () => {
    const sink: ScoreSink = new Map([['ChangeTypeAccuracy', scored(1)]]);
    const { log, lines } = collectingLog();

    logRunSummary({ sink, datasetName: 'd', log });

    expect(lines[0]).toContain('±n/a(n=1)');
  });
});

describe('repetitions of one fixture', () => {
  const summarise = async (runs: Array<[string, number | null]>) => {
    const sink: ScoreSink = new Map();
    let next: number | null = null;
    const [wrapped] = withScoreCollection(
      [{ ...evaluatorNamed('A', 0), evaluate: async () => ({ score: next }) }],
      sink
    );
    for (const [fixtureId, score] of runs) {
      next = score;
      await wrapped.evaluate({ metadata: { fixtureId } } as never);
    }
    const { log, lines } = collectingLog();
    const [row] = logRunSummary({ sink, datasetName: 'd', log });
    return { row, line: lines[0] };
  };

  it('counts as one sample, with the raw scores still shown', async () => {
    const { row, line } = await summarise([
      ['a', 1],
      ['a', 1],
      ['a', 0],
    ]);
    expect(row.stats.n).toBe(1);
    expect(line).toContain('mean 0.667 ±n/a(n=1) (n=1, 3 scores)');
  });

  it('averages within a fixture before averaging across fixtures', async () => {
    const { row, line } = await summarise([
      ['a', 1],
      ['a', 1],
      ['a', null],
      ['b', 0],
      ['c', null],
      ['c', null],
    ]);
    expect(row.stats).toMatchObject({ n: 2, mean: 0.5, naCount: 1 });
    expect(line).toContain('(n=2, 3 scores) [N/A×1]');
  });
});

describe('the suite pipeline (real evaluators through the real summary)', () => {
  it('reports ChangeTypeAccuracy as discriminating and ValidProposal as saturated', async () => {
    // End-to-end over the evaluators the spec actually selects: a well-formed proposal
    // every time (ValidProposal saturates at 1.0) with a model that gets 2 of 3 tuning
    // paths right (ChangeTypeAccuracy varies). The two summary lines must differ.
    const sink: ScoreSink = new Map();
    const sampled = withScoreCollection([changeTypeAccuracy, validProposal], sink);
    const proposal = {
      change_type: 'exception',
      summary: 'the FP cluster is one known-good host',
      title: 'Except the build agent',
      fp_pattern: 'the build agent runs java on every build',
      reasoning: '1. grouped the FPs 2. one host dominates 3. exception is tightest',
      confidence: 'high',
      exception_name: 'Build agent',
      exception_entries: [{ field: 'host.name', operator: 'is', value: 'build-agent-01' }],
    };

    for (const expected of ['exception', 'query', 'exception']) {
      await sampled[0].evaluate({
        output: proposal,
        expected: { change_type: expected },
      } as never);
      await sampled[1].evaluate({
        output: proposal,
        metadata: { ruleType: 'query' },
      } as never);
    }

    const { log, lines } = collectingLog();
    logRunSummary({ sink, datasetName: 'security: rule-tuning-workflow-decision', log });

    const accuracy = lines.find((line) => line.includes('ChangeTypeAccuracy'));
    const valid = lines.find((line) => line.includes('ValidProposal'));
    expect(accuracy).toContain('mean 0.667 ±');
    expect(accuracy).toContain('(n=3, 3 scores)');
    expect(accuracy).not.toContain('SATURATED');
    expect(valid).toContain('mean 1.000');
    expect(valid).toContain('SATURATED(no signal)');
  });
});
