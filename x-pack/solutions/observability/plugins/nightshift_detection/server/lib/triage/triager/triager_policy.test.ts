/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTriagerBudget, createTriagerSettings } from './triager_policy';

const settings = { maxCallsPerRun: 3, maxCallsPerDay: 10 };

describe('createTriagerBudget', () => {
  it('allows calls until the run limit and counts each consumed call', () => {
    const budget = createTriagerBudget({ settings, callsToday: 0 });

    expect(budget.remaining()).toBe(3);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.check()).toBeUndefined();
    expect(budget.tryConsume()).toBe(true);
    expect(budget.tryConsume()).toBe(false);
    expect(budget.check()).toBe('budget');
    expect(budget.callsMade).toBe(3);
  });

  it('stops at the day limit, counting the calls made earlier today once', () => {
    const budget = createTriagerBudget({ settings, callsToday: 9 });

    expect(budget.remaining()).toBe(1);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.remaining()).toBe(0);
    expect(budget.check()).toBe('budget');
  });

  it('has nothing left when the day is already over its limit', () => {
    const budget = createTriagerBudget({ settings, callsToday: 50 });

    expect(budget.remaining()).toBe(0);
    expect(budget.check()).toBe('budget');
  });

  it('allows no call when a limit is 0', () => {
    expect(
      createTriagerBudget({ settings: { ...settings, maxCallsPerRun: 0 }, callsToday: 0 }).check()
    ).toBe('budget');
  });

  it('counts whole calls when a limit is fractional', () => {
    const budget = createTriagerBudget({
      settings: { maxCallsPerRun: 2.5, maxCallsPerDay: 10 },
      callsToday: 0,
    });

    expect(budget.remaining()).toBe(2);
  });
});

describe('createTriagerSettings', () => {
  it('uses the deployment default except in spaces with an override', () => {
    const values = {
      mode: 'triager',
      maxCallsPerRun: 2,
      maxCallsPerDay: 10,
      timeoutMs: 5_000,
    } as const;
    const spaceSettings = createTriagerSettings({ ...values, spaceModes: { evals: 'template' } });

    expect(spaceSettings.get('default')).toEqual(values);
    expect(spaceSettings.get('evals')).toEqual({ ...values, mode: 'template' });
  });
});
