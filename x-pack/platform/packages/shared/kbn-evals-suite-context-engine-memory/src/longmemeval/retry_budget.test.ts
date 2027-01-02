/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRetryBudget } from './retry_budget';

describe('createRetryBudget', () => {
  it('is a tenth of the questions, with a floor of two', () => {
    const sizeOf = (questions: number) => createRetryBudget({ questions }).summary().size;

    expect(sizeOf(10)).toBe(2);
    expect(sizeOf(50)).toBe(5);
    expect(sizeOf(500)).toBe(50);
    expect(sizeOf(3)).toBe(2);
  });

  it('grants retries until the budget is spent, then none, and says why they were asked for', () => {
    const budget = createRetryBudget({ questions: 10, minimum: 2 });

    expect(budget.take('dreaming failed')).toBeDefined();
    expect(budget.take('recall failed')).toBeDefined();
    expect(budget.take('dreaming failed')).toBeUndefined();
    expect(budget.summary()).toEqual({
      size: 2,
      used: ['dreaming failed', 'recall failed'],
      denied: ['dreaming failed'],
    });
  });

  it('makes each retry wait twice as long as the one before, up to a limit', () => {
    const budget = createRetryBudget({ questions: 100, baseWaitMs: 1_000, maxWaitMs: 5_000 });

    const waits = [1, 2, 3, 4, 5].map(() => budget.take('r')?.waitMs);

    expect(waits).toEqual([1_000, 2_000, 4_000, 5_000, 5_000]);
  });
});
