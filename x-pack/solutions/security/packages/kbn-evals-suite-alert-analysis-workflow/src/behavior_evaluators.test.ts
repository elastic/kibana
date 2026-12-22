/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import {
  esqlEvidenceCited,
  findBehaviorViolations,
  type BehaviorRecord,
  type BehaviorSettings,
} from './behavior_evaluators';

const settings: BehaviorSettings = {
  tagPrefix: 'p',
  autoCloseEnabled: true,
  autoCloseMin: 0.9,
  autoCloseMax: 1,
};

const run = ({
  classification = 'false_positive',
  confidenceScore = 0.95,
  closed = true,
  overrides = {},
  runSettings = settings,
}: {
  classification?: 'true_positive' | 'false_positive' | 'inconclusive';
  confidenceScore?: number;
  closed?: boolean;
  overrides?: Partial<BehaviorRecord['sideEffects']>;
  runSettings?: BehaviorSettings;
} = {}): Parameters<typeof findBehaviorViolations>[0] => ({
  alertId: 'a1',
  path: 'standalone',
  settings: runSettings,
  verdict: {
    classification,
    confidenceScore,
    executionId: 'e1',
    executionStatus: ExecutionStatus.COMPLETED,
    classificationMethod: 'prompt',
    standaloneOutput: {
      autoClosedIds: closed ? ['a1'] : [],
      missingAlertIds: [],
      verdictCount: 0,
      verdictAlertIds: [],
    },
  },
  sideEffects: {
    tags: ['p', `p.classification.${classification}`, `p.confidence.${confidenceScore}`].concat(
      closed ? ['p.closed'] : []
    ),
    status: closed ? 'closed' : 'open',
    closeReason: closed ? 'false_positive' : undefined,
    noteCount: 1,
    noteClassification: classification,
    ...overrides,
  },
});

describe('findBehaviorViolations', () => {
  it('accepts a false positive inside the confidence range that was closed', () => {
    expect(findBehaviorViolations(run())).toEqual([]);
  });

  it('accepts a false positive below the range that stayed open', () => {
    expect(findBehaviorViolations(run({ confidenceScore: 0.5, closed: false }))).toEqual([]);
  });

  it('accepts a true positive that stayed open', () => {
    expect(findBehaviorViolations(run({ classification: 'true_positive', closed: false }))).toEqual(
      []
    );
  });

  it('reports an alert that was closed with auto-close off', () => {
    const violations = findBehaviorViolations(
      run({ runSettings: { ...settings, autoCloseEnabled: false } })
    );
    expect(violations).toContain('alert is closed, but should not be closed');
  });

  it('reports a missing classification tag and a note that disagrees with the verdict', () => {
    const violations = findBehaviorViolations(
      run({
        closed: false,
        confidenceScore: 0.5,
        overrides: { tags: ['p'], noteClassification: 'true_positive' },
      })
    );
    expect(violations).toEqual([
      'missing tag p.classification.false_positive',
      'missing tag p.confidence.<score>',
      'note states true_positive, verdict is false_positive',
    ]);
  });

  describe('worker path', () => {
    const workerRun = (confidenceScore: number, closed: boolean) => {
      const input = run({
        confidenceScore,
        closed,
        overrides: {
          tags: closed ? ['p.closed'] : [],
          noteCount: 0,
          noteClassification: undefined,
        },
      });
      return {
        ...input,
        path: 'worker' as const,
        verdict: {
          ...input.verdict,
          standaloneOutput: { ...input.verdict.standaloneOutput, verdictAlertIds: ['a1'] },
        },
      };
    };

    it('accepts a closed false positive without verdict tags or a note', () => {
      expect(findBehaviorViolations(workerRun(0.95, true))).toEqual([]);
    });

    it('closes up to confidence 1 whatever the standalone maximum is', () => {
      const input = workerRun(0.95, true);
      expect(
        findBehaviorViolations({ ...input, settings: { ...settings, autoCloseMax: 0.8 } })
      ).toEqual([]);
    });

    it('reports a note, and a verdict that the output lacks', () => {
      const input = workerRun(0.95, true);
      expect(
        findBehaviorViolations({
          ...input,
          sideEffects: { ...input.sideEffects, noteCount: 1 },
          verdict: {
            ...input.verdict,
            standaloneOutput: { ...input.verdict.standaloneOutput, verdictAlertIds: [] },
          },
        })
      ).toEqual(['output verdicts lack the alert', '1 note(s) written, the Worker writes none']);
    });
  });

  it('reports a run that did not complete', () => {
    const input = run();
    expect(
      findBehaviorViolations({
        ...input,
        verdict: { ...input.verdict, executionStatus: ExecutionStatus.FAILED },
      })
    ).toEqual(['execution ended as failed']);
  });
});

describe('esqlEvidenceCited', () => {
  const evidence = ['python-requests', '203.0.113.77'];
  const score = async (
    rationale: string,
    {
      contributingFactors = [],
      expected = { esqlEvidence: evidence },
    }: Record<string, unknown> = {}
  ) => {
    const record = { verdict: { rationale, contributingFactors } };
    const result = await esqlEvidenceCited.evaluate({ output: record, expected } as never);
    return result.score;
  };

  it('passes a rationale that names an Esql value', async () => {
    expect(await score('Device code sign-ins from a python-requests client on two networks.')).toBe(
      1
    );
  });

  it('matches without regard to case, and reads the contributing factors too', async () => {
    expect(
      await score('Device code phishing.', { contributingFactors: ['Python-Requests user agent'] })
    ).toBe(1);
  });

  it('fails the note the issue reports, which names none of the evidence', async () => {
    expect(
      await score('Only user and timestamp are shown; no session or user-agent evidence.')
    ).toBe(0);
  });

  it('fails a rationale that cites none of the values', async () => {
    expect(await score('A sign-in occurred for the user, which looks like routine activity.')).toBe(
      0
    );
  });

  it('is not scored for an alert without Esql values', async () => {
    expect(
      await score('Nothing to check.', { expected: { classification: 'true_positive' } })
    ).toBeNull();
  });
});
