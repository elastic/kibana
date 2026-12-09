/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assessDreamingRun } from './dreaming_events_checks';
import type { DreamingEventsOutput } from './dreaming_events';

const okOutput = (overrides: Partial<DreamingEventsOutput> = {}): DreamingEventsOutput => ({
  finalResponse: 'About 7 days.',
  taskStatus: 'ok',
  knowledge: [{ content: 'a fact' }],
  ...overrides,
});

const persisted = (id: string, score: number | null, name = 'dreaming-history-dated-share') => ({
  example: { id },
  evaluator: { name, score },
});

const allScores = (id = 'q') => [
  persisted(id, 0.5),
  persisted(id, 1, 'longmemeval-answer-accuracy'),
  persisted(id, 1.4, 'total-cost-usd'),
];

const assess = ({
  outputs = [okOutput()],
  scores = allScores(),
}: {
  outputs?: DreamingEventsOutput[];
  scores?: ReturnType<typeof persisted>[];
} = {}) =>
  assessDreamingRun({
    questionId: 'q',
    runs: outputs.map((output) => ({ metadata: { externalId: 'q' }, output })),
    persistedScores: scores,
  });

describe('assessDreamingRun', () => {
  it('has no problems for a run with knowledge and a persisted score', () => {
    expect(assess()).toEqual({ knowledgeCount: 1, persistedScored: 3, problems: [] });
  });

  it('reports a task error with its message', () => {
    const { problems } = assess({
      outputs: [
        {
          finalResponse: null,
          taskStatus: 'error',
          errorMessage: 'Transcript dreaming ended failed',
        },
      ],
    });

    expect(problems).toContain('task error: Transcript dreaming ended failed');
  });

  it('reports a run that wrote no knowledge', () => {
    expect(assess({ outputs: [okOutput({ knowledge: [] })] }).problems).toContain(
      'dreaming wrote no knowledge'
    );
  });

  it('reports each required score missing from the store, or null', () => {
    expect(assess({ scores: [] }).problems).toEqual([
      'dreaming-history-dated-share score not found in the score store',
      'longmemeval-answer-accuracy score not found in the score store',
      'total-cost-usd score not found in the score store',
    ]);
    expect(assess({ scores: [persisted('q', null), ...allScores().slice(1)] }).problems).toEqual([
      'dreaming-history-dated-share score not found in the score store',
    ]);
  });

  it('reports scores of another example', () => {
    expect(assess({ scores: [...allScores(), persisted('other', 0.5)] }).problems).toEqual([
      'Persisted scores carry unexpected example IDs: other',
    ]);
  });

  it('reports a number of runs other than one', () => {
    expect(assess({ outputs: [] }).problems).toContain('Expected one run, found 0');
  });
});
