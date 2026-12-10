/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  recoveryReferenceDataSchema,
  renderEarlierRounds,
  renderEarlierAnswers,
} from './recovery_reference_data';

describe('recoveryReferenceDataSchema', () => {
  it('accepts a recovery that sends no reference data, which has no earlier round to pass', () => {
    expect(recoveryReferenceDataSchema.safeParse(undefined).success).toBe(true);
    expect(
      recoveryReferenceDataSchema.safeParse({ earlier_rounds: [{ answer: 'a', tool_calls: [] }] })
        .success
    ).toBe(true);
  });
});

describe('renderEarlierRounds', () => {
  it('says so when there is no earlier round', () => {
    expect(renderEarlierRounds(undefined)).toBe('(not available)');
  });

  it('keeps every tool call when they fit, even when a later round has none', () => {
    const initial = {
      answer: 'Initial answer.',
      tool_calls: Array.from({ length: 40 }, (_, index) => ({
        tool_id: 'tool',
        arguments: {},
        result: `result ${index}`.padEnd(1_000, 'x'),
      })),
    };

    const rendered = renderEarlierRounds([initial, { answer: 'Follow-up.', tool_calls: [] }]);

    expect(rendered).not.toContain('omitted');
    expect(rendered).toContain('40. tool({})');
    expect(rendered).toContain('Follow-up.');
  });

  it('drops the oldest tool calls first when they do not fit, and keeps the latest', () => {
    const toolCalls = Array.from({ length: 200 }, (_, index) => ({
      tool_id: 'tool',
      arguments: {},
      result: `call-${index}-`.padEnd(3_000, 'x'),
    }));

    const rendered = renderEarlierRounds([{ answer: 'a', tool_calls: toolCalls }]);

    expect(rendered).toContain('earlier tool calls omitted here');
    expect(rendered).not.toContain('call-0-');
    expect(rendered).toContain('call-199-');
    expect(rendered.length).toBeLessThan(80_000);
  });

  it('fits all rounds under the judge input limit, however heavy they are', () => {
    const heavyRound = {
      answer: 'a'.repeat(20_000),
      tool_calls: Array.from({ length: 100 }, (_, index) => ({
        tool_id: 'tool',
        arguments: {},
        result: `${index}`.padEnd(3_000, 'x'),
      })),
    };
    const rounds = [heavyRound, heavyRound, heavyRound, heavyRound, heavyRound];

    expect(renderEarlierRounds(rounds).length).toBeLessThan(100_000);
    expect(renderEarlierAnswers(rounds).length).toBeLessThan(100_000);
    expect(renderEarlierRounds(rounds)).toContain('### Round 5');
  });
});
