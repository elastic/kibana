/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERT_COST,
  BATCH_ALERT_CAP,
  BATCH_OVERHEAD_COST,
  MIN_ALERTS_PER_RULE,
  allocateBudget,
  sweepBudgetOf,
} from './budget_allocation';
import { arrivalOf } from './replay_test_helpers';

const manyOf = (ruleId: string, count: number, overrides = {}) =>
  Array.from({ length: count }, (_, index) =>
    arrivalOf(`${ruleId}-${index}`, { ruleId, ...overrides })
  );

describe('budget allocation', () => {
  it('scales the hourly budget to one sweep', () => {
    expect(sweepBudgetOf(1300, 15)).toBe(325);
  });

  it('never spends more than the budget and counts batch overhead', () => {
    const alerts = [...manyOf('a', 200), ...manyOf('b', 200)];
    const { cost, batches } = allocateBudget({
      alerts,
      budget: 325,
      maxBatches: 10,
      severityFirst: false,
    });
    const taken = batches.reduce((sum, batch) => sum + batch.alerts.length, 0);
    expect(cost).toBe(batches.length * BATCH_OVERHEAD_COST + taken * ALERT_COST);
    expect(cost).toBeLessThanOrEqual(325);
  });

  it('gives each rule its minimum share before topping any rule up, so a deep rule cannot starve a quiet one', () => {
    const alerts = [
      ...manyOf('deep', 500, { riskScore: 73 }),
      ...manyOf('quiet', 5, { riskScore: 21 }),
    ];
    const { batches } = allocateBudget({
      alerts,
      budget: 60,
      maxBatches: 10,
      severityFirst: false,
    });
    const quiet = batches.find((batch) => batch.ruleId === 'quiet');
    expect(quiet?.alerts.length).toBe(5);
    expect(MIN_ALERTS_PER_RULE).toBeGreaterThan(5);
  });

  it('with severity first, a rule with a high alert takes a full batch in the first pass', () => {
    const quietRules = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].flatMap((rule) =>
      manyOf(rule, 300, { riskScore: 73 })
    );
    const alerts = [...manyOf('urgent', 300, { severity: 'high', riskScore: 21 }), ...quietRules];
    const off = allocateBudget({ alerts, budget: 325, maxBatches: 10, severityFirst: false });
    const on = allocateBudget({ alerts, budget: 325, maxBatches: 10, severityFirst: true });
    const urgentOff = off.batches.find((batch) => batch.ruleId === 'urgent')?.alerts.length ?? 0;
    const urgentOn = on.batches.find((batch) => batch.ruleId === 'urgent')?.alerts.length ?? 0;
    expect(urgentOn).toBe(BATCH_ALERT_CAP);
    expect(urgentOn).toBeGreaterThan(urgentOff);
  });

  it('serves no more rules than the free slots', () => {
    const alerts = ['a', 'b', 'c', 'd'].flatMap((rule) => manyOf(rule, 3));
    expect(
      allocateBudget({ alerts, budget: 325, maxBatches: 2, severityFirst: false }).batches
    ).toHaveLength(2);
  });
});
