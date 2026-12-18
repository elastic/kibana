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

const NAMES = [
  'longmemeval-answer-accuracy',
  'memory-dreaming-cost-usd',
  'agent-builder-answering-cost-usd',
  'total-cost-usd',
];
const EVIDENCE = ['memory-evidence-retention', 'memory-evidence-recalled'];

const persisted = (id: string, name: string, score: number | null = 1) => ({
  example: { id },
  evaluator: { name, score },
});

const allScores = (id: string) => [...NAMES, ...EVIDENCE].map((name) => persisted(id, name));

const run = (id: string, output: DreamingEventsOutput = okOutput()) => ({
  metadata: { externalId: id },
  output,
});

const assess = ({
  ids = ['q1', 'q2'],
  runs = ids.map((id) => run(id)),
  scores = ids.flatMap(allScores),
}: {
  ids?: string[];
  runs?: ReturnType<typeof run>[];
  scores?: ReturnType<typeof persisted>[];
} = {}) => assessDreamingRun({ selectedIds: ids, runs, persistedScores: scores });

describe('assessDreamingRun', () => {
  it('has no problems when every question has knowledge and all its scores', () => {
    expect(assess()).toEqual({
      knowledgeCount: 2,
      persistedScored: 12,
      erroredIds: [],
      retriedIds: [],
      problems: [],
    });
  });

  it('names the questions that needed another attempt, without calling that a problem', () => {
    const result = assess({
      runs: [run('q1', okOutput({ attempts: 2 })), run('q2', okOutput({ attempts: 1 }))],
    });

    expect(result.retriedIds).toEqual(['q1']);
    expect(result.problems).toEqual([]);
  });

  it('names the question whose task failed, and does not ask for its scores', () => {
    const result = assess({
      runs: [
        run('q1'),
        run('q2', {
          finalResponse: null,
          taskStatus: 'error',
          errorMessage: 'Transcript dreaming ended failed',
        }),
      ],
      scores: allScores('q1'),
    });

    expect(result.erroredIds).toEqual(['q2']);
    expect(result.problems).toEqual(['q2: task error: Transcript dreaming ended failed']);
  });

  it('reports a question with no run', () => {
    const result = assess({ runs: [run('q1')], scores: allScores('q1') });

    expect(result.problems).toEqual(['q2: missing task output']);
  });

  it('reports a question that wrote no knowledge', () => {
    const result = assess({
      runs: [run('q1'), run('q2', okOutput({ knowledge: [] }))],
    });

    expect(result.problems).toEqual(['q2: dreaming wrote no knowledge']);
  });

  it('reports each score missing from the store, or null, by question', () => {
    const result = assess({
      scores: [
        ...allScores('q1'),
        persisted('q2', NAMES[0], null),
        persisted('q2', NAMES[1]),
        persisted('q2', NAMES[3]),
        persisted('q2', EVIDENCE[0]),
        persisted('q2', EVIDENCE[1]),
      ],
    });

    expect(result.problems).toEqual([
      'q2: longmemeval-answer-accuracy score not found in the score store',
      'q2: agent-builder-answering-cost-usd score not found in the score store',
    ]);
    expect(result.persistedScored).toBe(10);
  });

  it('asks for the evidence scores of a question that has evidence to find', () => {
    const result = assess({
      ids: ['q1'],
      scores: NAMES.map((name) => persisted('q1', name)),
    });

    expect(result.problems).toEqual([
      'q1: memory-evidence-retention score not found in the score store',
      'q1: memory-evidence-recalled score not found in the score store',
    ]);
  });

  it('does not ask an abstention question for evidence scores, which it has none of', () => {
    const result = assess({
      ids: ['q1_abs'],
      scores: NAMES.map((name) => persisted('q1_abs', name)),
    });

    expect(result.problems).toEqual([]);
  });

  it('reports scores and runs of another example', () => {
    const result = assess({
      runs: [run('q1'), run('q2'), run('other')],
      scores: [...assessScores(), persisted('other', NAMES[0])],
    });

    expect(result.problems).toEqual([
      'Unexpected example IDs in runs: other',
      'Persisted scores carry unexpected example IDs: other',
    ]);
  });

  it('fails the run when more than a third of the questions were answered without memory', () => {
    const memoryless = (id: string) =>
      run(
        id,
        okOutput({
          answeringCalls: {
            toolCalls: 1,
            recallCalls: 1,
            recallErrors: 0,
            recallEmpty: 1,
            answeredWithoutMemory: true,
            toolsCalled: ['recall'],
            flaggedIndexReads: [],
            looksLikeRefusal: true,
            asks: 1,
          },
        })
      );
    const ids = ['q1', 'q2', 'q3'];

    const oneOfThree = assess({ ids, runs: [memoryless('q1'), run('q2'), run('q3')] });
    const twoOfThree = assess({ ids, runs: [memoryless('q1'), memoryless('q2'), run('q3')] });

    expect(oneOfThree.problems).toEqual([]);
    expect(twoOfThree.problems).toEqual([
      '2 of 3 questions were answered without memory (no recall call, or every recall failed or found nothing): q1, q2',
    ]);
  });
});

function assessScores() {
  return ['q1', 'q2'].flatMap(allScores);
}
