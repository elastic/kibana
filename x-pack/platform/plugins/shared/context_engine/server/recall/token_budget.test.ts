/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AiIndexRecallResult,
  RecallResult,
  SessionEventRecallResult,
  SessionMemoryRecallResult,
} from '@kbn/context-engine-common';
import { packResultsToTokenBudget } from './token_budget';

const aiIndexResultWithExactTokens = (id: string, tokens: number): AiIndexRecallResult => {
  const shellLength = JSON.stringify({ id, source: 'ai_index:ops', content: '' }).length;
  return {
    id,
    source: 'ai_index:ops',
    content: 'x'.repeat(tokens * 4 - shellLength),
  };
};

describe('packResultsToTokenBudget', () => {
  it('returns an empty array for empty input', () => {
    expect(packResultsToTokenBudget([], 100)).toEqual([]);
  });

  it('packs whole results in rank order when their sum is under or equal to the budget', () => {
    const underBudget = [
      aiIndexResultWithExactTokens('ki-1', 30),
      aiIndexResultWithExactTokens('ki-2', 30),
      aiIndexResultWithExactTokens('ki-3', 30),
    ];
    const exactBudget = [
      aiIndexResultWithExactTokens('ki-1', 40),
      aiIndexResultWithExactTokens('ki-2', 60),
    ];

    expect(packResultsToTokenBudget(underBudget, 100)).toEqual(underBudget);
    expect(packResultsToTokenBudget(exactBudget, 100)).toEqual(exactBudget);
  });

  it('stops at the first result that exceeds the budget without skipping ahead to smaller results', () => {
    const first = aiIndexResultWithExactTokens('ki-1', 40);
    const secondTooLarge = aiIndexResultWithExactTokens('ki-2', 70);
    const thirdSmall = aiIndexResultWithExactTokens('ki-3', 20);

    expect(packResultsToTokenBudget([first, secondTooLarge, thirdSmall], 100)).toEqual([first]);
  });

  it('always keeps the top-ranked result when it alone exceeds the budget and omits later results', () => {
    const oversized = aiIndexResultWithExactTokens('ki-1', 150);
    const secondSmall = aiIndexResultWithExactTokens('ki-2', 20);

    expect(packResultsToTokenBudget([oversized], 100)).toEqual([oversized]);
    expect(packResultsToTokenBudget([oversized, secondSmall], 100)).toEqual([oversized]);
  });

  describe('serialized result token counting', () => {
    const first: AiIndexRecallResult = {
      id: 'ki-1',
      source: 'ai_index:ops',
      content: 'abcd',
    };
    const asciiMemory: SessionMemoryRecallResult = {
      id: 'm1',
      session_id: 's1',
      source: 'session_memory',
      date: '2026-11-21T10:00:00.000Z',
      content: 'hello',
      attributes: { team: 'ops' },
    };
    const assistantEvent: SessionEventRecallResult = {
      id: 'e1',
      session_id: 's1',
      source: 'session_events',
      date: '2026-11-21T09:55:00.000Z',
      role: 'assistant',
      content: 'done',
    };

    it.each<[string, RecallResult, number]>([
      ['minimal AI index result', first, 14],
      [
        'AI index result with date and attributes',
        {
          ...first,
          date: '2026-11-20T10:00:00.000Z',
          attributes: { service: 'checkout' },
        },
        31,
      ],
      ['AI index result with JSON-escaped content', { ...first, content: '\n\n""' }, 15],
      ['session memory result with session_id and attributes', asciiMemory, 34],
      ['session memory result with non-ASCII content', { ...asciiMemory, content: '日本語' }, 36],
      ['session event result with assistant role', assistantEvent, 32],
      ['session event result with user role', { ...assistantEvent, role: 'user' }, 30],
    ])('counts the full serialized %s against the budget', (_label, second, secondTokens) => {
      const exactTotal = 14 + secondTokens;

      expect(packResultsToTokenBudget([first, second], exactTotal)).toEqual([first, second]);
      expect(packResultsToTokenBudget([first, second], exactTotal - 1)).toEqual([first]);
    });
  });
});
