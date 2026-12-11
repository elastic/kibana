/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LongMemEvalExample, LongMemEvalHistorySession } from './dataset';
import type { DreamingEventsOutput } from './dreaming_events';
import {
  createCostEvaluators,
  createDreamingEventsEvaluators,
  historyYearsOf,
  toDreamingEventsDataset,
  toSessionEvents,
  totalCostUsd,
} from './dreaming_events';
import type { StageSpend } from './spend';

const session = (
  overrides: Partial<LongMemEvalHistorySession> = {}
): LongMemEvalHistorySession => ({
  sourceIndex: 0,
  sessionId: 'session-00',
  occurredAtRaw: '2023/01/08 (Sun) 17:26',
  occurredAt: '2023-01-08T17:26',
  messages: [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi' },
    { role: 'user', content: 'more' },
  ],
  ...overrides,
});

const example: LongMemEvalExample = {
  id: 'q',
  input: { question: 'How many days?', questionDate: '2023/02/01 (Wed) 10:20' },
  output: { expected: '7 days' },
  metadata: {
    externalId: 'q',
    questionType: 'temporal-reasoning',
    abstention: false,
    split: 'dev',
    evidenceSessionIds: [],
    sessionCount: 1,
    sourceRevision: 'r',
    sourceSha256: 's',
    splitRevision: 'r',
    referenceJudgeRevision: 'r',
    indexSchemaVersion: 'v',
    promptVersion: 'v',
    armId: 'a',
    suiteVersion: 'v',
  },
};

const evaluateWith = async (
  evaluator: ReturnType<typeof createCostEvaluators>[number],
  output: DreamingEventsOutput
) =>
  evaluator.evaluate({
    input: example.input,
    output,
    expected: example.output,
    metadata: example.metadata,
  });

const spend = (overrides: Partial<StageSpend> = {}): StageSpend => ({
  inputTokens: 1_000,
  outputTokens: 100,
  cachedTokens: 0,
  costUsd: 0.5,
  unpricedTokens: 0,
  models: ['anthropic-claude-4-6-sonnet'],
  ...overrides,
});

const okOutput = (overrides: Partial<DreamingEventsOutput> = {}): DreamingEventsOutput => ({
  finalResponse: 'About 7 days.',
  taskStatus: 'ok',
  historyYears: ['2023'],
  currentYear: '2026',
  knowledge: [
    { content: 'The person went to MoMA on January 8, 2023.' },
    { content: 'The person likes modern art.' },
    { content: 'The person plans a trip in 2026.' },
    { content: 'The person owns a bike.' },
  ],
  ...overrides,
});

describe('toSessionEvents', () => {
  it('dates every event by the session date, five seconds apart, in UTC', () => {
    const events = toSessionEvents(session());

    expect(events.map(({ event_at: eventAt }) => eventAt)).toEqual([
      '2023-01-08T17:26:00.000Z',
      '2023-01-08T17:26:05.000Z',
      '2023-01-08T17:26:10.000Z',
    ]);
  });

  it('pairs a user message and its reply into one turn', () => {
    const events = toSessionEvents(session());

    expect(events.map(({ turn_id: turnId }) => turnId)).toEqual([
      'session-00-t0',
      'session-00-t0',
      'session-00-t1',
    ]);
    expect(events.map(({ type }) => type)).toEqual(['user', 'assistant', 'user']);
  });

  it('keeps the text as it is, so the only date is event_at', () => {
    const [first] = toSessionEvents(session());

    expect(first.content).toBe('hello');
  });
});

describe('historyYearsOf', () => {
  it('lists each year of the sessions once', () => {
    expect(
      historyYearsOf([
        session(),
        session({ occurredAt: '2023-02-01T10:00' }),
        session({ occurredAt: '2024-02-01T10:00' }),
      ])
    ).toEqual(['2023', '2024']);
  });
});

describe('toDreamingEventsDataset', () => {
  it('keeps the examples of the suite data under the name of this spike', () => {
    const dataset = toDreamingEventsDataset({
      dataset: { name: 'poc', description: 'poc', tags: ['t'], examples: [example] },
    });

    expect(dataset.name).toBe('context-engine-memory: longmemeval-dreaming-events-v1');
    expect(dataset.examples).toEqual([example]);
  });
});

describe('cost evaluators', () => {
  const byName = (name: string) => {
    const evaluator = createCostEvaluators().find((candidate) => candidate.name === name);
    if (!evaluator) {
      throw new Error(`No evaluator ${name}`);
    }
    return evaluator;
  };

  const withSpend = okOutput({
    dreamingSpend: spend({ inputTokens: 164_641, outputTokens: 14_683, costUsd: 1.05 }),
    answeringSpend: spend({ inputTokens: 81_482, outputTokens: 209, costUsd: 0.37 }),
    dreamingDurationMs: 90_000,
    answeringCalls: {
      llmCalls: 2,
      toolCalls: 1,
      lastCallInputTokens: 51_104,
    },
    traceId: 'trace-1',
    priceTableVersion: '2026-11-11',
    attempts: 2,
    discardedCostUsd: 0.4,
  });

  it('scores only the cost of each stage and of both, lower being better', async () => {
    const evaluators = createCostEvaluators();

    expect(evaluators.map(({ name }) => name)).toEqual([
      'memory-dreaming-cost-usd',
      'agent-builder-answering-cost-usd',
      'total-cost-usd',
    ]);
    // Only dreaming is the memory's to move, so only it is judged as a regression.
    expect(evaluators.map(({ direction }) => direction)).toEqual([
      'minimize',
      'neutral',
      'neutral',
    ]);
    expect((await evaluateWith(byName('memory-dreaming-cost-usd'), withSpend)).score).toBe(1.05);
    expect((await evaluateWith(byName('agent-builder-answering-cost-usd'), withSpend)).score).toBe(
      0.37
    );
    expect((await evaluateWith(byName('total-cost-usd'), withSpend)).score).toBeCloseTo(1.42, 4);
  });

  it('keeps the tokens, and what dreaming wrote, in the metadata of the stage', async () => {
    const dreaming = await evaluateWith(byName('memory-dreaming-cost-usd'), withSpend);
    const answering = await evaluateWith(byName('agent-builder-answering-cost-usd'), withSpend);

    expect(dreaming.metadata).toEqual({
      component: 'memory',
      inputTokens: 164_641,
      outputTokens: 14_683,
      cachedTokens: 0,
      models: ['anthropic-claude-4-6-sonnet'],
      unpricedTokens: 0,
      knowledgeCount: 4,
      datedShare: 0.25,
      currentYearShare: 0.25,
      dreamingDurationMs: 90_000,
    });
    expect(answering.metadata).toMatchObject({
      component: 'agent_builder',
      inputTokens: 81_482,
      outputTokens: 209,
      llmCalls: 2,
      toolCalls: 1,
      lastCallInputTokens: 51_104,
      traceId: 'trace-1',
    });
    expect((await evaluateWith(byName('total-cost-usd'), withSpend)).metadata).toEqual({
      priceTableVersion: '2026-11-11',
      attempts: 2,
      discardedCostUsd: 0.4,
    });
  });

  it('leaves the current year share out when the history has the current year, as it cannot tell', async () => {
    const result = await evaluateWith(
      byName('memory-dreaming-cost-usd'),
      okOutput({ historyYears: ['2026'], dreamingSpend: spend() })
    );

    expect(result.metadata).toMatchObject({ currentYearShare: null });
  });

  it('has no dated share for knowledge that is empty', async () => {
    const result = await evaluateWith(
      byName('memory-dreaming-cost-usd'),
      okOutput({ knowledge: [], dreamingSpend: spend() })
    );

    expect(result.metadata).toMatchObject({
      knowledgeCount: 0,
      datedShare: null,
      currentYearShare: null,
    });
  });

  it('is unavailable, not zero, when a stage could not be priced', async () => {
    const unpriced = okOutput({
      dreamingSpend: spend({ costUsd: null, unpricedTokens: 1_100 }),
      answeringSpend: spend(),
    });

    expect(totalCostUsd(unpriced)).toBeNull();
    expect(await evaluateWith(byName('total-cost-usd'), unpriced)).toMatchObject({
      score: null,
      label: 'unavailable',
    });
    expect(await evaluateWith(byName('memory-dreaming-cost-usd'), unpriced)).toMatchObject({
      score: null,
      label: 'unavailable',
      metadata: { unpricedTokens: 1_100 },
    });
    expect((await evaluateWith(byName('agent-builder-answering-cost-usd'), unpriced)).score).toBe(
      0.5
    );
  });

  it('is unavailable for a failed task', async () => {
    expect(
      await evaluateWith(byName('memory-dreaming-cost-usd'), {
        finalResponse: null,
        taskStatus: 'error',
        dreamingSpend: spend(),
      })
    ).toEqual({ score: null, label: 'unavailable' });
  });
});

describe('createDreamingEventsEvaluators', () => {
  it('has the three cost evaluators, each by a different name', () => {
    const names = createDreamingEventsEvaluators().map(({ name }) => name);

    expect(names).toEqual([
      'memory-dreaming-cost-usd',
      'agent-builder-answering-cost-usd',
      'total-cost-usd',
    ]);
  });
});
