/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AiIndexRecallResult,
  RecallFormat,
  RecallResult,
  SessionEventRecallResult,
  SessionMemoryRecallResult,
} from '@kbn/context-engine-common';
import { estimateTextTokens } from '../utils/estimate_tokens';
import { formatRecallResultsAsYaml } from './format';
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
  it.each<RecallFormat>(['json', 'yaml'])(
    'returns empty results and 0 tokens for empty input in %s mode',
    (format) => {
      expect(packResultsToTokenBudget([], 100, format)).toEqual({
        results: [],
        estimatedTokens: 0,
      });
    }
  );

  it('defaults to json format when format is omitted', () => {
    const results = [
      aiIndexResultWithExactTokens('ki-1', 40),
      aiIndexResultWithExactTokens('ki-2', 60),
    ];

    expect(packResultsToTokenBudget(results, 100)).toEqual(
      packResultsToTokenBudget(results, 100, 'json')
    );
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

    expect(packResultsToTokenBudget(underBudget, 100)).toEqual({
      results: underBudget,
      estimatedTokens: 90,
    });
    expect(packResultsToTokenBudget(exactBudget, 100)).toEqual({
      results: exactBudget,
      estimatedTokens: 100,
    });
  });

  it('stops at the first result that exceeds the budget without skipping ahead to smaller results', () => {
    const first = aiIndexResultWithExactTokens('ki-1', 40);
    const secondTooLarge = aiIndexResultWithExactTokens('ki-2', 70);
    const thirdSmall = aiIndexResultWithExactTokens('ki-3', 20);

    expect(packResultsToTokenBudget([first, secondTooLarge, thirdSmall], 100)).toEqual({
      results: [first],
      estimatedTokens: 40,
    });
  });

  it.each<RecallFormat>(['json', 'yaml'])(
    'always keeps the top-ranked result when it alone exceeds the budget in %s mode',
    (format) => {
      const oversized = aiIndexResultWithExactTokens('ki-1', 150);
      const secondSmall = aiIndexResultWithExactTokens('ki-2', 20);
      const expectedTokens =
        format === 'json' ? 150 : estimateTextTokens(formatRecallResultsAsYaml([oversized]));

      expect(packResultsToTokenBudget([oversized], 50, format)).toEqual({
        results: [oversized],
        estimatedTokens: expectedTokens,
      });
      expect(packResultsToTokenBudget([oversized, secondSmall], 50, format)).toEqual({
        results: [oversized],
        estimatedTokens: expectedTokens,
      });
    }
  );

  it('fits more heavily escaped multiline results under the same budget in yaml than in json', () => {
    const quotedContent = [
      '```json',
      '{"service":"checkout","path":"C:\\\\app\\\\config","note":"check \\"pool\\" limit"}',
      '{"service":"payments","path":"C:\\\\app\\\\rules","note":"retry \\"timeout\\" errors"}',
      '```',
    ].join('\n');
    const first: AiIndexRecallResult = {
      id: 'ki-1',
      source: 'ai_index:ops',
      content: quotedContent,
    };
    const second: AiIndexRecallResult = {
      id: 'ki-2',
      source: 'ai_index:ops',
      content: quotedContent,
    };

    const jsonFirstTokens = estimateTextTokens(JSON.stringify(first));
    const jsonTwoTokens = jsonFirstTokens + estimateTextTokens(JSON.stringify(second));
    const yamlTwoTokens = estimateTextTokens(formatRecallResultsAsYaml([first, second]));

    expect(yamlTwoTokens).toBeLessThan(jsonTwoTokens);
    expect(packResultsToTokenBudget([first, second], yamlTwoTokens, 'yaml')).toEqual({
      results: [first, second],
      estimatedTokens: yamlTwoTokens,
    });
    expect(packResultsToTokenBudget([first, second], yamlTwoTokens, 'json')).toEqual({
      results: [first],
      estimatedTokens: jsonFirstTokens,
    });
  });

  it('keeps the rendered YAML context within token_budget for multiline Markdown results', () => {
    const markdown = [
      '# Checkout Incident Runbook',
      '- Check p95 latency',
      '- Inspect DB pool usage',
      '- Verify downstream errors',
      '- Review recent deploys',
      '- Confirm canary health',
      '- Inspect thread dumps',
      '- Check retry storm logs',
      '- Notify on-call owner',
      '- Roll back if degraded',
    ].join('\n');
    const results: AiIndexRecallResult[] = Array.from({ length: 20 }, (_, index) => ({
      id: `ki-${index + 1}`,
      source: 'ai_index:runbooks',
      date: '2026-12-01T09:42:17.000Z',
      content: markdown,
    }));

    const packed = packResultsToTokenBudget(results, 1000, 'yaml');

    expect(packed.results.length).toBeGreaterThan(1);
    expect(packed.results.length).toBeLessThan(results.length);
    const renderedTokens = estimateTextTokens(formatRecallResultsAsYaml(packed.results));
    expect(packed.estimatedTokens).toBe(renderedTokens);
    expect(renderedTokens).toBeLessThanOrEqual(1000);
    expect(
      estimateTextTokens(formatRecallResultsAsYaml(results.slice(0, packed.results.length + 1)))
    ).toBeGreaterThan(1000);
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
    ])('counts the full JSON-serialized %s against the budget', (_label, second, secondTokens) => {
      const exactTotal = 14 + secondTokens;

      expect(packResultsToTokenBudget([first, second], exactTotal, 'json')).toEqual({
        results: [first, second],
        estimatedTokens: exactTotal,
      });
      expect(packResultsToTokenBudget([first, second], exactTotal - 1, 'json')).toEqual({
        results: [first],
        estimatedTokens: 14,
      });
    });

    it.each<[string, RecallResult, number]>([
      ['minimal AI index result', first, 31],
      [
        'AI index result with date and attributes',
        {
          ...first,
          date: '2026-11-20T10:00:00.000Z',
          attributes: { service: 'checkout' },
        },
        50,
      ],
      ['session memory result with session_id and attributes', asciiMemory, 53],
      ['session memory result with non-ASCII content', { ...asciiMemory, content: '日本語' }, 55],
      ['session event result with assistant role', assistantEvent, 50],
      ['session event result with user role', { ...assistantEvent, role: 'user' }, 49],
    ])('counts the full YAML-serialized %s against the budget', (_label, second, exactTotal) => {
      const firstOnlyTokens = estimateTextTokens(formatRecallResultsAsYaml([first]));
      expect(estimateTextTokens(formatRecallResultsAsYaml([first, second]))).toBe(exactTotal);
      expect(packResultsToTokenBudget([first, second], exactTotal, 'yaml')).toEqual({
        results: [first, second],
        estimatedTokens: exactTotal,
      });
      expect(packResultsToTokenBudget([first, second], exactTotal - 1, 'yaml')).toEqual({
        results: [first],
        estimatedTokens: firstOnlyTokens,
      });
    });
  });
});
