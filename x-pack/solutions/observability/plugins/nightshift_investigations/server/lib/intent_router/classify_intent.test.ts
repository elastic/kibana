/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { classifyIntent } from './classify_intent';
import type { Decider, DeciderOutput } from './deciders/types';

const logger = loggingSystemMock.createLogger();

const decides = (output: DeciderOutput): jest.MockedFunction<Decider> =>
  jest.fn().mockResolvedValue(output);

const classify = (params: Partial<Parameters<typeof classifyIntent>[0]>) =>
  classifyIntent({
    text: 'checkout is down, look into it',
    strategies: ['vector', 'decision', 'llm'],
    deciders: {},
    timeoutMs: 1000,
    logger,
    ...params,
  });

describe('classifyIntent', () => {
  it('stops at the first confident decider', async () => {
    const llm = decides({ intent: 'ask', confidence: 1, confident: true });
    const decision = await classify({
      deciders: {
        vector: decides({ intent: 'ask', confidence: 0.6, confident: false }),
        decision: decides({ intent: 'investigate', confidence: 0.9, confident: true }),
        llm,
      },
    });

    expect(decision).toMatchObject({ intent: 'investigate', decidedBy: 'decision' });
    expect(decision.stages.map(({ decider }) => decider)).toEqual(['vector', 'decision']);
    expect(llm).not.toHaveBeenCalled();
  });

  it('lets the last decider decide without being confident', async () => {
    const decision = await classify({
      strategies: ['vector', 'llm'],
      deciders: {
        vector: decides({ intent: 'ask', confidence: 0.55, confident: false }),
        llm: decides({ intent: 'investigate', confidence: 0.6, confident: false }),
      },
    });

    expect(decision).toMatchObject({ intent: 'investigate', confidence: 0.6, decidedBy: 'llm' });
  });

  it('passes the vector neighbours to later deciders and keeps them out of the result', async () => {
    const examples = [
      { text: 'checkout is throwing 500s', intent: 'investigate' as const, score: 0.9 },
    ];
    const llm = decides({ intent: 'investigate', confidence: 0.9, confident: true });
    const decision = await classify({
      strategies: ['vector', 'llm'],
      deciders: {
        vector: decides({ intent: 'investigate', confidence: 0.6, confident: false, examples }),
        llm,
      },
    });

    expect(llm.mock.calls[0][0].examples).toEqual(examples);
    expect(decision.stages[0]).not.toHaveProperty('examples');
  });

  it('records a failing or missing decider and moves on', async () => {
    const decision = await classify({
      deciders: {
        vector: jest.fn().mockRejectedValue(new Error('search failed')),
        llm: decides({ intent: 'investigate', confidence: 0.9, confident: true }),
      },
    });

    expect(decision.decidedBy).toBe('llm');
    expect(decision.stages.map(({ decider, error }) => [decider, error])).toEqual([
      ['vector', 'search failed'],
      ['decision', 'unavailable'],
      ['llm', undefined],
    ]);
  });

  it('falls back to ask when every decider abstains', async () => {
    const decision = await classify({
      strategies: ['decision'],
      deciders: { decision: decides({ confidence: 0, confident: false, error: 'unavailable' }) },
    });

    expect(decision).toMatchObject({ intent: 'ask', decidedBy: 'fallback' });
  });

  it('falls back to ask without calling a decider when nothing is left after normalization', async () => {
    const vector = decides({ intent: 'investigate', confidence: 1, confident: true });
    const decision = await classify({ text: '<@U07ABC> <!here>', deciders: { vector } });

    expect(decision).toMatchObject({ intent: 'ask', decidedBy: 'fallback', stages: [] });
    expect(vector).not.toHaveBeenCalled();
  });

  describe('time budget', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('falls back to ask when a decider outlives the budget, even if it ignores the signal', async () => {
      const llm = decides({ intent: 'investigate', confidence: 1, confident: true });
      const pending = classify({
        timeoutMs: 500,
        deciders: { vector: jest.fn(() => new Promise<DeciderOutput>(() => {})), llm },
      });
      await jest.advanceTimersByTimeAsync(500);
      const decision = await pending;

      expect(decision).toMatchObject({ intent: 'ask', decidedBy: 'fallback' });
      expect(decision.stages).toEqual([
        expect.objectContaining({ decider: 'vector', error: 'timeout' }),
      ]);
      expect(llm).not.toHaveBeenCalled();
    });
  });
});
